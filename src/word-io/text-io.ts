/**
 * 纯文本（.txt）与 Markdown（.md）双向转换（支持 UTF-8 / UTF-8 BOM / GB18030 自动编码探测）。
 */
import iconv from 'iconv-lite';
import {
  createBlankWordAst,
  type DocBlock,
  type DocInline,
  type DocParagraphBlock,
  type DocTableCell,
  type KaijuanDocAst,
  type WordTextEncoding,
} from '../shared/word.ts';

export function decodeTextSmart(bytes: Uint8Array): { text: string; encoding: WordTextEncoding } {
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'utf-8-bom' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: iconv.decode(Buffer.from(bytes), 'gb18030'), encoding: 'gb18030' };
  }
}

export function encodeTextWithEncoding(text: string, encoding: WordTextEncoding): Uint8Array {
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

export function txtBytesToAst(bytes: Uint8Array): { ast: KaijuanDocAst; encoding: WordTextEncoding } {
  const { text, encoding } = decodeTextSmart(bytes);
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const ast = createBlankWordAst();
  ast.blocks = lines.map((line) => ({
    kind: 'paragraph',
    inlines: line !== '' ? [{ kind: 'text', text: line }] : [],
  }));
  return { ast, encoding };
}

function parseMdInlines(raw: string): DocInline[] {
  const inlines: DocInline[] = [];
  const re = /(\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) {
      inlines.push({ kind: 'text', text: raw.slice(last, m.index) });
    }
    if (m[2] !== undefined) inlines.push({ kind: 'text', text: m[2], bold: true });
    else if (m[3] !== undefined) inlines.push({ kind: 'text', text: m[3], strike: true });
    else if (m[4] !== undefined) inlines.push({ kind: 'text', text: m[4], italic: true });
    else if (m[5] !== undefined) inlines.push({ kind: 'text', text: m[5], fontFamily: 'Consolas' });
    else if (m[6] !== undefined && m[7] !== undefined) {
      inlines.push({ kind: 'text', text: m[6], linkUrl: m[7], colorHex: '#0563C1', underline: true });
    }
    last = m.index + m[0].length;
  }
  if (last < raw.length) {
    inlines.push({ kind: 'text', text: raw.slice(last) });
  }
  return inlines;
}

function splitMdTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function mdBytesToAst(bytes: Uint8Array): { ast: KaijuanDocAst; encoding: WordTextEncoding } {
  const { text, encoding } = decodeTextSmart(bytes);
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: DocBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }

    // 围栏代码块
    if (line.trim().startsWith('```')) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        kind: 'paragraph',
        inlines: [{ kind: 'text', text: codeLines.join('\n'), fontFamily: 'Consolas' }],
      });
      continue;
    }

    // GFM 表格
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*[-:]+(?:\s*\|\s*[-:]+)+\s*\|?\s*$/.test(lines[i + 1]!)
    ) {
      const headerCells = splitMdTableRow(line);
      const rows: DocTableCell[][] = [
        headerCells.map((cell) => ({
          isHeader: true,
          fillHex: '#F4F4F5',
          paragraphs: [{ kind: 'paragraph', inlines: parseMdInlines(cell) }],
        })),
      ];
      i += 2;
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== '') {
        const vals = splitMdTableRow(lines[i]!);
        rows.push(
          vals.map((cell) => ({
            paragraphs: [{ kind: 'paragraph', inlines: parseMdInlines(cell) }],
          })),
        );
        i++;
      }
      blocks.push({ kind: 'table', rows });
      continue;
    }

    // 标题
    const hMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hMatch) {
      blocks.push({
        kind: 'paragraph',
        headingLevel: hMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
        inlines: parseMdInlines(hMatch[2]!.trim()),
      });
      i++;
      continue;
    }

    // 无序列表
    const ulMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (ulMatch) {
      blocks.push({
        kind: 'paragraph',
        list: { kind: 'bullet', level: 0 },
        inlines: parseMdInlines(ulMatch[1]!),
      });
      i++;
      continue;
    }

    // 有序列表
    const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (olMatch) {
      blocks.push({
        kind: 'paragraph',
        list: { kind: 'ordered', level: 0 },
        inlines: parseMdInlines(olMatch[1]!),
      });
      i++;
      continue;
    }

    blocks.push({ kind: 'paragraph', inlines: parseMdInlines(line) });
    i++;
  }

  const ast = createBlankWordAst();
  ast.blocks = blocks.length > 0 ? blocks : [{ kind: 'paragraph', inlines: [] }];
  return { ast, encoding };
}

function paragraphPlainText(p: DocParagraphBlock): string {
  return p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('');
}

export function astToTxtBytes(ast: KaijuanDocAst, encoding: WordTextEncoding = 'utf-8'): Uint8Array {
  const lines: string[] = [];
  for (const b of ast.blocks) {
    if (b.kind === 'paragraph') {
      lines.push(paragraphPlainText(b));
    } else if (b.kind === 'table') {
      for (const row of b.rows) {
        lines.push(row.map((c) => c.paragraphs.map(paragraphPlainText).join(' ')).join('\t'));
      }
    }
  }
  return encodeTextWithEncoding(lines.join('\r\n'), encoding);
}

function inlineToMd(inl: DocInline): string {
  if (inl.kind === 'image') return '';
  let t = inl.text;
  if (inl.linkUrl) t = `[${t}](${inl.linkUrl})`;
  if (inl.strike) t = `~~${t}~~`;
  if (inl.italic) t = `*${t}*`;
  if (inl.bold) t = `**${t}**`;
  return t;
}

export function astToMdBytes(ast: KaijuanDocAst, encoding: WordTextEncoding = 'utf-8'): Uint8Array {
  const parts: string[] = [];
  for (const b of ast.blocks) {
    if (b.kind === 'paragraph') {
      const content = b.inlines.map(inlineToMd).join('');
      if (b.headingLevel) parts.push(`${'#'.repeat(b.headingLevel)} ${content}`);
      else if (b.list?.kind === 'bullet') parts.push(`- ${content}`);
      else if (b.list?.kind === 'ordered') parts.push(`1. ${content}`);
      else parts.push(content);
    } else if (b.kind === 'table' && b.rows.length > 0) {
      const firstRow = b.rows[0]!;
      const colCount = firstRow.length;
      const fmtRow = (r: DocTableCell[]) =>
        `| ${r.map((c) => c.paragraphs.map((p) => p.inlines.map(inlineToMd).join('')).join(' ').replace(/\|/g, '\\|')).join(' | ')} |`;
      const tblLines = [fmtRow(firstRow), `| ${Array(colCount).fill('---').join(' | ')} |`];
      for (let i = 1; i < b.rows.length; i++) {
        tblLines.push(fmtRow(b.rows[i]!));
      }
      parts.push(tblLines.join('\n'));
    }
  }
  return encodeTextWithEncoding(parts.join('\n\n'), encoding);
}
