/**
 * 生产级 .docx <-> KaijuanDocAst 高保真双向转换（基于 fflate + saxes 流式读取，docx@9.18.0 写出）。
 */
import { unzipSync } from 'fflate';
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
import {
  createBlankWordAst,
  type DocAlign,
  type DocParagraphBlock,
  type DocTableCell,
  type DocTextRun,
  type KaijuanDocAst,
} from '../shared/word.ts';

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

const VALID_DOCX_HIGHLIGHTS = new Set([
  'black',
  'blue',
  'cyan',
  'darkBlue',
  'darkCyan',
  'darkGray',
  'darkGreen',
  'darkMagenta',
  'darkRed',
  'darkYellow',
  'green',
  'lightGray',
  'magenta',
  'none',
  'red',
  'white',
  'yellow',
]);

function normalizeDocxHighlight(raw?: string): string | undefined {
  if (!raw) return undefined;
  if (VALID_DOCX_HIGHLIGHTS.has(raw)) return raw;
  const lower = raw.toLowerCase();
  if (lower.includes('ff0') || lower.includes('fef08a') || lower.includes('yellow')) return 'yellow';
  if (lower.includes('green') || lower.includes('bbf7d0')) return 'green';
  if (lower.includes('cyan') || lower.includes('bae6fd')) return 'cyan';
  if (lower.includes('pink') || lower.includes('fecdd3') || lower.includes('magenta')) return 'magenta';
  return 'yellow';
}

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
    page: createBlankWordAst().page,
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
    } else if (tag === 'w:vertAlign' && curRun) {
      const val = String(node.attributes['w:val'] ?? '');
      if (val === 'subscript') curRun.sub = true;
      else if (val === 'superscript') curRun.sup = true;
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
        // W2 纵向跨行合并（w:vMerge restart/continue）精确还原为 HTML/AST rowspan
        const activeVMerge = new Map<number, { cell: DocTableCell; colspan: number }>();
        const rows: DocTableCell[][] = [];
        for (const rawRow of curTable) {
          const outRow: DocTableCell[] = [];
          let colSlot = 0;
          for (const rc of rawRow) {
            const cspan = Math.max(1, rc.colspan);
            if (rc.vMerge === 'continue') {
              const origin = activeVMerge.get(colSlot);
              if (origin) {
                origin.cell.rowspan = (origin.cell.rowspan ?? 1) + 1;
              }
              colSlot += cspan;
              continue;
            }
            // 新单元格覆盖该列槽的旧 vMerge 状态
            for (let k = colSlot; k < colSlot + cspan; k++) activeVMerge.delete(k);

            const docCell: DocTableCell = {
              ...(cspan > 1 ? { colspan: cspan } : {}),
              ...(rc.fillHex ? { fillHex: rc.fillHex } : {}),
              paragraphs: rc.paragraphs.length > 0 ? rc.paragraphs : [{ kind: 'paragraph', inlines: [] }],
            };
            if (rc.vMerge === 'restart') {
              activeVMerge.set(colSlot, { cell: docCell, colspan: cspan });
            }
            outRow.push(docCell);
            colSlot += cspan;
          }
          if (outRow.length > 0) rows.push(outRow);
        }
        if (rows.length > 0) {
          ast.blocks.push({ kind: 'table', rows });
        }
      }
      curTable = null;
    }
  });

  parser.write(dec.decode(docEntry)).close();
  if (ast.blocks.length === 0) {
    ast.blocks.push({ kind: 'paragraph', inlines: [] });
  }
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
    const hl = normalizeDocxHighlight(inl.highlight);
    const run = new TextRun({
      text: inl.text,
      bold: inl.bold,
      italics: inl.italic,
      underline: inl.underline ? { type: UnderlineType.SINGLE } : undefined,
      strike: inl.strike,
      subScript: inl.sub,
      superScript: inl.sup,
      color: inl.colorHex ? inl.colorHex.replace(/^#/, '') : undefined,
      highlight: hl as 'yellow' | undefined,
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

export async function astToDocxBytes(ast: KaijuanDocAst): Promise<Uint8Array> {
  const children: Array<Paragraph | Table> = [];
  for (const blk of ast.blocks) {
    if (blk.kind === 'paragraph') {
      children.push(buildDocxParagraph(blk));
    } else if (blk.kind === 'table') {
      // W2 精确写出纵向跨行合并（RESTART + 后续行按逻辑列槽自动补 CONTINUE 续接单元格）
      const activeSpan = new Map<number, { remaining: number; colspan: number; fillHex?: string }>();
      const cellBorders = {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'A1A1AA' },
      };

      const tableRows: TableRow[] = [];
      for (const row of blk.rows) {
        const outCells: TableCell[] = [];
        let colSlot = 0;

        const flushPendingContinues = (): void => {
          while (activeSpan.has(colSlot)) {
            const sp = activeSpan.get(colSlot)!;
            outCells.push(
              new TableCell({
                columnSpan: sp.colspan > 1 ? sp.colspan : undefined,
                verticalMerge: VerticalMergeType.CONTINUE,
                shading: sp.fillHex
                  ? { type: ShadingType.CLEAR, fill: sp.fillHex.replace(/^#/, ''), color: 'auto' }
                  : undefined,
                borders: cellBorders,
                children: [new Paragraph('')],
              }),
            );
            sp.remaining -= 1;
            if (sp.remaining <= 0) activeSpan.delete(colSlot);
            colSlot += sp.colspan;
          }
        };

        for (const cell of row) {
          flushPendingContinues();
          const cspan = Math.max(1, cell.colspan ?? 1);
          const rspan = Math.max(1, cell.rowspan ?? 1);
          outCells.push(
            new TableCell({
              columnSpan: cspan > 1 ? cspan : undefined,
              verticalMerge: rspan > 1 ? VerticalMergeType.RESTART : undefined,
              shading: cell.fillHex
                ? { type: ShadingType.CLEAR, fill: cell.fillHex.replace(/^#/, ''), color: 'auto' }
                : undefined,
              borders: cellBorders,
              children: (cell.paragraphs.length > 0 ? cell.paragraphs : [{ kind: 'paragraph' as const, inlines: [] }]).map(
                buildDocxParagraph,
              ),
            }),
          );
          if (rspan > 1) {
            activeSpan.set(colSlot, { remaining: rspan - 1, colspan: cspan, fillHex: cell.fillHex });
          }
          colSlot += cspan;
        }
        flushPendingContinues();
        tableRows.push(new TableRow({ children: outCells }));
      }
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
        children: children.length > 0 ? children : [new Paragraph('')],
      },
    ],
  });

  const buf = await Packer.toBuffer(doc);
  return new Uint8Array(buf);
}
