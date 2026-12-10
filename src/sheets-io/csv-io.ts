/**
 * 中文 CSV / TSV 编码自动探测与双向转换（papaparse + iconv-lite）。
 * 自动区分 UTF-8 BOM / 严格 UTF-8 / GB18030（GBK），解决 Windows 中文 Excel/WPS 导出 CSV 乱码。
 */
import iconv from 'iconv-lite';
import Papa from 'papaparse';
import type { CsvEncoding, UniverCellData, UniverWorkbookData } from './types.ts';

export interface DecodedCsv {
  encoding: CsvEncoding;
  text: string;
}

export function decodeCsvBytes(bytes: Uint8Array): DecodedCsv {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      encoding: 'utf-8-bom',
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
    };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { encoding: 'utf-8', text };
  } catch {
    return {
      encoding: 'gb18030',
      text: iconv.decode(Buffer.from(bytes), 'gb18030'),
    };
  }
}

export function encodeCsvText(text: string, encoding: CsvEncoding): Uint8Array {
  if (encoding === 'gb18030') {
    return new Uint8Array(iconv.encode(text, 'gb18030'));
  }
  const utf8 = Buffer.from(text, 'utf-8');
  if (encoding === 'utf-8-bom') {
    return new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]));
  }
  return new Uint8Array(utf8);
}

function parseCellScalar(raw: string): UniverCellData {
  const trimmed = raw.trim();
  if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) {
    // 保留带前导零的编号（如 00123）或超长数字串（如身份证/订单号）为文本，防止精度丢失
    const hasLeadingZero = /^0\d/.test(trimmed) || /^-0\d/.test(trimmed);
    if (!hasLeadingZero && trimmed.length <= 15) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return { v: n, t: 2 };
    }
  }
  return { v: raw, t: 1 };
}

export function csvBytesToUniver(
  bytes: Uint8Array,
  id: string,
  name: string,
  delimiter: ',' | '\t' = ',',
): { workbook: UniverWorkbookData; encoding: CsvEncoding } {
  const { encoding, text } = decodeCsvBytes(bytes);
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: 'greedy',
  });
  const rows = parsed.data;
  const cellData: Record<number, Record<number, UniverCellData>> = {};
  let maxCol = 1;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    if (row.length > maxCol) maxCol = row.length;
    const rowMap: Record<number, UniverCellData> = {};
    for (let c = 0; c < row.length; c++) {
      const raw = row[c] ?? '';
      if (raw !== '') {
        rowMap[c] = parseCellScalar(raw);
      }
    }
    if (Object.keys(rowMap).length > 0) {
      cellData[r] = rowMap;
    }
  }

  const sheetId = 'sheet_0';
  const sheetName = name.replace(/\.(csv|tsv)$/i, '').slice(0, 31) || 'Sheet1';
  const workbook: UniverWorkbookData = {
    id,
    name,
    appVersion: '3.0.0-alpha',
    locale: 'zhCN',
    styles: {},
    sheetOrder: [sheetId],
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: sheetName,
        rowCount: Math.max(rows.length + 50, 200),
        columnCount: Math.max(maxCol + 10, 26),
        cellData,
      },
    },
  };
  return { workbook, encoding };
}

export function univerToCsvBytes(
  workbook: UniverWorkbookData,
  encoding: CsvEncoding = 'utf-8-bom',
  delimiter: ',' | '\t' = ',',
  sheetId?: string,
): Uint8Array {
  const targetId = sheetId ?? workbook.sheetOrder[0];
  const sheet = targetId !== undefined ? workbook.sheets[targetId] : undefined;
  if (sheet === undefined) {
    return encodeCsvText('', encoding);
  }

  let maxRow = -1;
  let maxCol = -1;
  for (const [rKey, rowObj] of Object.entries(sheet.cellData ?? {})) {
    const r = Number(rKey);
    if (!Number.isInteger(r) || r < 0) continue;
    for (const [cKey, cell] of Object.entries(rowObj ?? {})) {
      const c = Number(cKey);
      if (!Number.isInteger(c) || c < 0) continue;
      if (cell !== undefined && cell !== null && (cell.v !== undefined && cell.v !== null && cell.v !== '')) {
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
      }
    }
  }

  if (maxRow < 0 || maxCol < 0) {
    return encodeCsvText('', encoding);
  }

  const matrix: string[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const rowObj = sheet.cellData[r];
    const line: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      const cell = rowObj?.[c];
      if (cell === undefined || cell === null || cell.v === undefined || cell.v === null) {
        line.push('');
      } else if (cell.t === 3) {
        line.push(cell.v ? 'TRUE' : 'FALSE');
      } else {
        line.push(String(cell.v));
      }
    }
    matrix.push(line);
  }

  const serialized = Papa.unparse(matrix, { delimiter, newline: '\r\n' }) + '\r\n';
  return encodeCsvText(serialized, encoding);
}
