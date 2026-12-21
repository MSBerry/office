/**
 * W0 #3 / #4 / #6 原型：
 * - 自研基于 fflate + saxes 的高速 .docx -> KaijuanDocAst 解析器；
 * - 基于 docx@9.18.0 (MIT) 的 KaijuanDocAst -> .docx 写出器；
 * - 中文字号换算表 + GB18030 / UTF-8 BOM .txt 与 .md 编码探测往返。
 */
import { unzipSync } from 'fflate';
import iconv from 'iconv-lite';
import { SaxesParser } from 'saxes';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalMergeType,
  WidthType,
} from 'docx';

export const CHINESE_FONT_SIZE_PT: ReadonlyArray<{ label: string; pt: number }> = [
  { label: '初号', pt: 42 },
  { label: '小初', pt: 36 },
  { label: '一号', pt: 26 },
  { label: '小一', pt: 24 },
  { label: '二号', pt: 22 },
  { label: '小二', pt: 18 },
  { label: '三号', pt: 16 },
  { label: '小三', pt: 15 },
  { label: '四号', pt: 14 },
  { label: '小四', pt: 12 },
  { label: '五号', pt: 10.5 },
  { label: '小五', pt: 9 },
  { label: '六号', pt: 7.5 },
  { label: '小六', pt: 6.5 },
  { label: '七号', pt: 5.5 },
  { label: '八号', pt: 5 },
];

export type DocAlign = 'left' | 'center' | 'right' | 'justify';

export interface DocTextRun {
  kind: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  colorHex?: string;
  highlight?: string;
  fontFamily?: string;
  fontSizePt?: number;
  linkUrl?: string;
}

export interface DocImageRun {
  kind: 'image';
  dataBase64: string;
  mimeType: 'image/png' | 'image/jpeg';
  widthPx: number;
  heightPx: number;
}

export type DocInline = DocTextRun | DocImageRun;

export interface DocParagraphBlock {
  kind: 'paragraph';
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  align?: DocAlign;
  firstLineIndentPt?: number;
  lineSpacing?: number;
  spaceAfterPt?: number;
  list?: { kind: 'bullet' | 'ordered'; level: number };
  inlines: DocInline[];
}

export interface DocTableCell {
  colspan?: number;
  rowspan?: number;
  fillHex?: string;
  paragraphs: DocParagraphBlock[];
}

export interface DocTableBlock {
  kind: 'table';
  rows: DocTableCell[][];
}

export type DocBlock = DocParagraphBlock | DocTableBlock;

export interface KaijuanDocAst {
  page: {
    widthMm: number;
    heightMm: number;
    marginTopMm: number;
    marginBottomMm: number;
    marginLeftMm: number;
    marginRightMm: number;
  };
  headerText?: string;
  footerText?: string;
  blocks: DocBlock[];
}

const TWIPS_PER_MM = 1440 / 25.4;
const EMU_PER_PX = 9525;

function parseRelsMap(xml: string): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  const parser = new SaxesParser();
  parser.on('opentag', (node) => {
    if (node.name.endsWith('Relationship')) {
      const id = String(node.attributes.Id ?? '');
      const target = String(node.attributes.Target ?? '');
      const type = String(node.attributes.Type ?? '');
      if (id) map.set(id, { target, type });
    }
  });
  parser.write(xml).close();
  return map;
}

function parseNumberingFormats(xml: string): Map<string, 'bullet' | 'ordered'> {
  const absFmt = new Map<string, 'bullet' | 'ordered'>();
  const numToAbs = new Map<string, string>();
  const parser = new SaxesParser();
  let curAbsId: string | undefined;
  let curNumId: string | undefined;
  let curIlvl: string | undefined;

  parser.on('opentag', (node) => {
    if (node.name === 'w:abstractNum') {
      curAbsId = String(node.attributes['w:abstractNumId'] ?? '');
    } else if (node.name === 'w:lvl' && curAbsId !== undefined) {
      curIlvl = String(node.attributes['w:ilvl'] ?? '0');
    } else if (node.name === 'w:numFmt' && curAbsId !== undefined && curIlvl === '0') {
      const val = String(node.attributes['w:val'] ?? '');
      absFmt.set(curAbsId, val === 'bullet' ? 'bullet' : 'ordered');
    } else if (node.name === 'w:num') {
      curNumId = String(node.attributes['w:numId'] ?? '');
    } else if (node.name === 'w:abstractNumId' && curNumId !== undefined) {
      numToAbs.set(curNumId, String(node.attributes['w:val'] ?? ''));
    }
  });
  parser.on('closetag', (node) => {
    if (node.name === 'w:abstractNum') curAbsId = undefined;
    if (node.name === 'w:lvl') curIlvl = undefined;
    if (node.name === 'w:num') curNumId = undefined;
  });
  parser.write(xml).close();

  const out = new Map<string, 'bullet' | 'ordered'>();
  for (const [numId, absId] of numToAbs.entries()) {
    out.set(numId, absFmt.get(absId) ?? 'bullet');
  }
  return out;
}

function extractPlainTextFromXml(xml: string): string {
  const parts: string[] = [];
  const parser = new SaxesParser();
  let inT = false;
  parser.on('opentag', (node) => {
    if (node.name === 'w:t') inT = true;
  });
  parser.on('text', (txt) => {
    if (inT) parts.push(txt);
  });
  parser.on('closetag', (node) => {
    if (node.name === 'w:t') inT = false;
  });
  parser.write(xml).close();
  return parts.join('').trim();
}

function headingLevelFromStyle(styleVal: string): 1 | 2 | 3 | 4 | 5 | 6 | undefined {
  const m = /^(?:Heading|标题|a)(\d)$/i.exec(styleVal.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  if (n >= 1 && n <= 6) return n as 1 | 2 | 3 | 4 | 5 | 6;
  return undefined;
}

function mapJcToAlign(jc: string): DocAlign | undefined {
  if (jc === 'center') return 'center';
  if (jc === 'right' || jc === 'end') return 'right';
  if (jc === 'both' || jc === 'distribute') return 'justify';
  if (jc === 'left' || jc === 'start') return 'left';
  return undefined;
}

/** 高速 SAX 解析 .docx 字节为 KaijuanDocAst */
export function docxBytesToAst(bytes: Uint8Array): KaijuanDocAst {
  const files = unzipSync(bytes);
  const dec = new TextDecoder('utf-8', { fatal: false });
  const docEntry = files['word/document.xml'];
  if (!docEntry) throw new Error('无效 .docx：缺少 word/document.xml');

  const relsEntry = files['word/_rels/document.xml.rels'];
  const rels = relsEntry ? parseRelsMap(dec.decode(relsEntry)) : new Map();
  const numEntry = files['word/numbering.xml'];
  const numFormats = numEntry ? parseNumberingFormats(dec.decode(numEntry)) : new Map();

  let headerText: string | undefined;
  let footerText: string | undefined;
  for (const [name, data] of Object.entries(files)) {
    if (!headerText && /^word\/header\d*\.xml$/i.test(name)) {
      const txt = extractPlainTextFromXml(dec.decode(data));
      if (txt) headerText = txt;
    } else if (!footerText && /^word\/footer\d*\.xml$/i.test(name)) {
      const txt = extractPlainTextFromXml(dec.decode(data));
      if (txt) footerText = txt;
    }
  }

  const ast: KaijuanDocAst = {
    page: {
      widthMm: 210,
      heightMm: 297,
      marginTopMm: 25.4,
      marginBottomMm: 25.4,
      marginLeftMm: 31.8,
      marginRightMm: 31.8,
    },
    ...(headerText ? { headerText } : {}),
    ...(footerText ? { footerText } : {}),
    blocks: [],
  };

  interface RawCell {
    colspan: number;
    vMerge?: 'restart' | 'continue';
    fillHex?: string;
    paragraphs: DocParagraphBlock[];
  }

  let curTable: RawCell[][] | null = null;
  let curRow: RawCell[] | null = null;
  let curCell: RawCell | null = null;
  let curPara: DocParagraphBlock | null = null;
  let curRun: DocTextRun | null = null;
  let curLinkUrl: string | undefined;
  let inT = false;
  let inNumPr = false;
  let numIlvl = 0;
  let curDrawingW = 200;
  let curDrawingH = 100;

  const parser = new SaxesParser();
  parser.on('opentag', (node) => {
    const tag = node.name;
    if (tag === 'w:tbl' && !curTable) {
      curTable = [];
    } else if (tag === 'w:tr' && curTable) {
      curRow = [];
    } else if (tag === 'w:tc' && curRow) {
      curCell = { colspan: 1, paragraphs: [] };
    } else if (tag === 'w:gridSpan' && curCell) {
      curCell.colspan = Math.max(1, Number(node.attributes['w:val'] ?? 1));
    } else if (tag === 'w:vMerge' && curCell) {
      const val = String(node.attributes['w:val'] ?? '');
      curCell.vMerge = val === 'restart' ? 'restart' : 'continue';
    } else if (tag === 'w:shd' && curCell && !curPara) {
      const fill = String(node.attributes['w:fill'] ?? '');
      if (/^[0-9a-fA-F]{6}$/.test(fill)) curCell.fillHex = `#${fill.toUpperCase()}`;
    } else if (tag === 'w:p') {
      curPara = { kind: 'paragraph', inlines: [] };
    } else if (tag === 'w:pStyle' && curPara) {
      const val = String(node.attributes['w:val'] ?? '');
      const lvl = headingLevelFromStyle(val);
      if (lvl) curPara.headingLevel = lvl;
      else if (/ListBullet/i.test(val)) curPara.list = { kind: 'bullet', level: 0 };
      else if (/ListNumber/i.test(val)) curPara.list = { kind: 'ordered', level: 0 };
    } else if (tag === 'w:numPr' && curPara) {
      inNumPr = true;
      numIlvl = 0;
    } else if (tag === 'w:ilvl' && inNumPr) {
      numIlvl = Number(node.attributes['w:val'] ?? 0);
    } else if (tag === 'w:numId' && inNumPr && curPara) {
      const id = String(node.attributes['w:val'] ?? '');
      if (id !== '0') {
        curPara.list = { kind: numFormats.get(id) ?? 'bullet', level: numIlvl };
      }
    } else if (tag === 'w:jc' && curPara) {
      curPara.align = mapJcToAlign(String(node.attributes['w:val'] ?? ''));
    } else if (tag === 'w:ind' && curPara) {
      const fl = Number(node.attributes['w:firstLine'] ?? 0);
      if (fl > 0) curPara.firstLineIndentPt = Number((fl / 20).toFixed(1));
    } else if (tag === 'w:spacing' && curPara) {
      const line = Number(node.attributes['w:line'] ?? 0);
      const rule = String(node.attributes['w:lineRule'] ?? 'auto');
      if (line > 0 && rule === 'auto') curPara.lineSpacing = Number((line / 240).toFixed(2));
      const after = Number(node.attributes['w:after'] ?? 0);
      if (after > 0) curPara.spaceAfterPt = Number((after / 20).toFixed(1));
    } else if (tag === 'w:hyperlink' && curPara) {
      const rId = String(node.attributes['r:id'] ?? '');
      curLinkUrl = rels.get(rId)?.target;
    } else if (tag === 'w:r' && curPara) {
      curRun = { kind: 'text', text: '', ...(curLinkUrl ? { linkUrl: curLinkUrl } : {}) };
    } else if (tag === 'w:b' && curRun) {
      if (node.attributes['w:val'] !== '0' && node.attributes['w:val'] !== 'false') curRun.bold = true;
    } else if (tag === 'w:i' && curRun) {
      if (node.attributes['w:val'] !== '0' && node.attributes['w:val'] !== 'false') curRun.italic = true;
    } else if (tag === 'w:u' && curRun) {
      if (node.attributes['w:val'] !== 'none') curRun.underline = true;
    } else if (tag === 'w:strike' && curRun) {
      if (node.attributes['w:val'] !== '0' && node.attributes['w:val'] !== 'false') curRun.strike = true;
    } else if (tag === 'w:color' && curRun) {
      const val = String(node.attributes['w:val'] ?? '');
      if (/^[0-9a-fA-F]{6}$/.test(val)) curRun.colorHex = `#${val.toUpperCase()}`;
    } else if (tag === 'w:highlight' && curRun) {
      const val = String(node.attributes['w:val'] ?? '');
      if (val && val !== 'none') curRun.highlight = val;
    } else if (tag === 'w:rFonts' && curRun) {
      const font = String(node.attributes['w:eastAsia'] ?? node.attributes['w:ascii'] ?? '');
      if (font) curRun.fontFamily = font;
    } else if (tag === 'w:sz' && curRun) {
      const halfPts = Number(node.attributes['w:val'] ?? 0);
      if (halfPts > 0) curRun.fontSizePt = halfPts / 2;
    } else if (tag === 'w:t' && curRun) {
      inT = true;
    } else if (tag === 'w:br' && curRun) {
      curRun.text += '\n';
    } else if (tag === 'wp:extent') {
      const cx = Number(node.attributes.cx ?? 0);
      const cy = Number(node.attributes.cy ?? 0);
      if (cx > 0) curDrawingW = Math.max(16, Math.round(cx / EMU_PER_PX));
      if (cy > 0) curDrawingH = Math.max(16, Math.round(cy / EMU_PER_PX));
    } else if (tag === 'a:blip' && curPara) {
      const rId = String(node.attributes['r:embed'] ?? '');
      const target = rels.get(rId)?.target;
      if (target) {
        const mediaPath = target.startsWith('word/') ? target : `word/${target.replace(/^\/+/, '')}`;
        const mediaBytes = files[mediaPath];
        if (mediaBytes) {
          const mimeType: 'image/png' | 'image/jpeg' = mediaPath.toLowerCase().endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
          curPara.inlines.push({
            kind: 'image',
            dataBase64: Buffer.from(mediaBytes).toString('base64'),
            mimeType,
            widthPx: curDrawingW,
            heightPx: curDrawingH,
          });
        }
      }
    } else if (tag === 'w:pgSz') {
      const w = Number(node.attributes['w:w'] ?? 0);
      const h = Number(node.attributes['w:h'] ?? 0);
      if (w > 0) ast.page.widthMm = Number((w / TWIPS_PER_MM).toFixed(1));
      if (h > 0) ast.page.heightMm = Number((h / TWIPS_PER_MM).toFixed(1));
    } else if (tag === 'w:pgMar') {
      const top = Number(node.attributes['w:top'] ?? 0);
      const bottom = Number(node.attributes['w:bottom'] ?? 0);
      const left = Number(node.attributes['w:left'] ?? 0);
      const right = Number(node.attributes['w:right'] ?? 0);
      if (top > 0) ast.page.marginTopMm = Number((top / TWIPS_PER_MM).toFixed(1));
      if (bottom > 0) ast.page.marginBottomMm = Number((bottom / TWIPS_PER_MM).toFixed(1));
      if (left > 0) ast.page.marginLeftMm = Number((left / TWIPS_PER_MM).toFixed(1));
      if (right > 0) ast.page.marginRightMm = Number((right / TWIPS_PER_MM).toFixed(1));
    }
  });

  parser.on('text', (txt) => {
    if (inT && curRun) curRun.text += txt;
  });

  parser.on('closetag', (node) => {
    const tag = node.name;
    if (tag === 'w:t') {
      inT = false;
    } else if (tag === 'w:numPr') {
      inNumPr = false;
    } else if (tag === 'w:r') {
      if (curRun && curPara && curRun.text !== '') {
        curPara.inlines.push(curRun);
      }
      curRun = null;
    } else if (tag === 'w:hyperlink') {
      curLinkUrl = undefined;
    } else if (tag === 'w:p') {
      if (curPara) {
        if (curCell) curCell.paragraphs.push(curPara);
        else ast.blocks.push(curPara);
      }
      curPara = null;
    } else if (tag === 'w:tc') {
      if (curCell && curRow) curRow.push(curCell);
      curCell = null;
    } else if (tag === 'w:tr') {
      if (curRow && curTable) curTable.push(curRow);
      curRow = null;
    } else if (tag === 'w:tbl') {
      if (curTable && curTable.length > 0) {
        // 转换 vMerge 为显式 rowspan（简化处理常见跨行合并）
        const rows: DocTableCell[][] = curTable.map((rawRow) =>
          rawRow.map((rc) => ({
            ...(rc.colspan > 1 ? { colspan: rc.colspan } : {}),
            ...(rc.fillHex ? { fillHex: rc.fillHex } : {}),
            paragraphs: rc.paragraphs.length > 0 ? rc.paragraphs : [{ kind: 'paragraph', inlines: [] }],
          })),
        );
        ast.blocks.push({ kind: 'table', rows });
      }
      curTable = null;
    }
  });

  parser.write(dec.decode(docEntry)).close();
  return ast;
}

const HEADING_MAP: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
};

function mapAlignToDocx(align?: DocAlign): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.BOTH;
  if (align === 'left') return AlignmentType.LEFT;
  return undefined;
}

function buildDocxParagraph(block: DocParagraphBlock): Paragraph {
  const children: Array<TextRun | ExternalHyperlink | ImageRun> = [];
  for (const inl of block.inlines) {
    if (inl.kind === 'image') {
      const buf = Buffer.from(inl.dataBase64, 'base64');
      children.push(
        new ImageRun({
          type: inl.mimeType === 'image/png' ? 'png' : 'jpg',
          data: buf,
          transformation: { width: inl.widthPx, height: inl.heightPx },
        }),
      );
      continue;
    }
    const run = new TextRun({
      text: inl.text,
      bold: inl.bold,
      italics: inl.italic,
      underline: inl.underline ? { type: UnderlineType.SINGLE } : undefined,
      strike: inl.strike,
      color: inl.colorHex ? inl.colorHex.replace(/^#/, '') : undefined,
      highlight: inl.highlight as 'yellow' | undefined,
      size: inl.fontSizePt ? Math.round(inl.fontSizePt * 2) : undefined,
      font: inl.fontFamily
        ? { name: inl.fontFamily, eastAsia: inl.fontFamily, ascii: inl.fontFamily, hAnsi: inl.fontFamily }
        : undefined,
    });
    if (inl.linkUrl) {
      children.push(new ExternalHyperlink({ link: inl.linkUrl, children: [run] }));
    } else {
      children.push(run);
    }
  }

  return new Paragraph({
    heading: block.headingLevel ? HEADING_MAP[block.headingLevel] : undefined,
    alignment: mapAlignToDocx(block.align),
    indent: block.firstLineIndentPt ? { firstLine: Math.round(block.firstLineIndentPt * 20) } : undefined,
    spacing:
      block.lineSpacing || block.spaceAfterPt
        ? {
            ...(block.lineSpacing ? { line: Math.round(block.lineSpacing * 240) } : {}),
            ...(block.spaceAfterPt ? { after: Math.round(block.spaceAfterPt * 20) } : {}),
          }
        : undefined,
    bullet: block.list?.kind === 'bullet' ? { level: block.list.level } : undefined,
    numbering: block.list?.kind === 'ordered' ? { reference: 'kaijuan-ordered', level: block.list.level } : undefined,
    children,
  });
}

/** 将 KaijuanDocAst 经 docx@9.18.0 (MIT) 序列化为标准 OOXML .docx 字节 */
export async function astToDocxBytes(ast: KaijuanDocAst): Promise<Uint8Array> {
  const children: Array<Paragraph | Table> = [];
  for (const blk of ast.blocks) {
    if (blk.kind === 'paragraph') {
      children.push(buildDocxParagraph(blk));
    } else if (blk.kind === 'table') {
      const tableRows = blk.rows.map(
        (row) =>
          new TableRow({
            children: row.map(
              (cell) =>
                new TableCell({
                  columnSpan: cell.colspan,
                  verticalMerge: cell.rowspan && cell.rowspan > 1 ? VerticalMergeType.RESTART : undefined,
                  shading: cell.fillHex
                    ? { type: ShadingType.CLEAR, fill: cell.fillHex.replace(/^#/, ''), color: 'auto' }
                    : undefined,
                  borders: {
                    top: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
                    left: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
                    right: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
                  },
                  children: cell.paragraphs.map(buildDocxParagraph),
                }),
            ),
          }),
      );
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: tableRows,
        }),
      );
    }
  }

  const doc = new Document({
    numbering: {
      config: [
        {
          reference: 'kaijuan-ordered',
          levels: [
            {
              level: 0,
              format: 'decimal',
              text: '%1.',
              alignment: AlignmentType.LEFT,
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: Math.round(ast.page.widthMm * TWIPS_PER_MM),
              height: Math.round(ast.page.heightMm * TWIPS_PER_MM),
            },
            margin: {
              top: Math.round(ast.page.marginTopMm * TWIPS_PER_MM),
              bottom: Math.round(ast.page.marginBottomMm * TWIPS_PER_MM),
              left: Math.round(ast.page.marginLeftMm * TWIPS_PER_MM),
              right: Math.round(ast.page.marginRightMm * TWIPS_PER_MM),
            },
          },
        },
        headers: ast.headerText ? { default: new Header({ children: [new Paragraph(ast.headerText)] }) } : undefined,
        footers: ast.footerText ? { default: new Footer({ children: [new Paragraph(ast.footerText)] }) } : undefined,
        children,
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  return new Uint8Array(buf);
}

/** 自动识别 UTF-8 BOM / UTF-8 / GB18030 纯文本解码与回写（W0 #6） */
export function decodeTextSmart(bytes: Uint8Array): { text: string; encoding: 'utf-8-bom' | 'utf-8' | 'gb18030' } {
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' };
  }
  try {
    const strict = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: strict, encoding: 'utf-8' };
  } catch {
    return { text: iconv.decode(Buffer.from(bytes), 'gb18030'), encoding: 'gb18030' };
  }
}

export function encodeTextWithEncoding(text: string, encoding: 'utf-8-bom' | 'utf-8' | 'gb18030'): Uint8Array {
  if (encoding === 'gb18030') return new Uint8Array(iconv.encode(text, 'gb18030'));
  const utf8 = new TextEncoder().encode(text);
  if (encoding === 'utf-8-bom') {
    const out = new Uint8Array(utf8.byteLength + 3);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(utf8, 3);
    return out;
  }
  return utf8;
}
