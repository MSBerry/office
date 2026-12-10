/**
 * .xlsx <-> Univer IWorkbookData 双向转换（基于 S0 实测胜出的 @office-kit/xlsx@0.28.0）。
 * S1 覆盖：多工作表、隐藏状态、标签色、全部基础值与公式+缓存值、合并单元格、冻结窗格、列宽行高、核心单元格样式。
 */
import { loadWorkbook, workbookToBytes } from '@office-kit/xlsx/io';
import { fromBuffer } from '@office-kit/xlsx/node';
import { addWorksheet, createWorkbook, iterWorksheets, setSheetState } from '@office-kit/xlsx/workbook';
import {
  getFreezePanes,
  getMergedCells,
  iterCells,
  mergeCells,
  setCell,
  setColumnWidth,
  setFreezePanes,
  setRowHeight,
  setSheetTabColor,
} from '@office-kit/xlsx/worksheet';
import {
  isErrorValue,
  isFormulaValue,
  isRichTextValue,
  makeFormula,
  richTextToString,
  type CellValue,
} from '@office-kit/xlsx/cell';
import {
  builtinFormatCode,
  colorToHex,
  makeAlignment,
  makeFont,
  rgbColor,
  setCellAlignment,
  setCellBackgroundColor,
  setCellFont,
  setCellNumberFormat,
  type HorizontalAlignment,
  type VerticalAlignment,
} from '@office-kit/xlsx/styles';
import {
  createBlankWorkbookData,
  type UniverCellData,
  type UniverMergeRange,
  type UniverSheetData,
  type UniverStyleData,
  type UniverWorkbookData,
} from './types.ts';

/** Excel 字符宽度 → 像素（S0 #6 中文表格基准换算） */
export function excelColWidthToPx(chars: number): number {
  return Math.max(24, Math.round(chars * 7.8 + 12));
}

export function pxToExcelColWidth(px: number): number {
  return Math.max(2, Number(((px - 12) / 7.8).toFixed(2)));
}

function dateToExcelSerial(d: Date, date1904 = false): number {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return (d.getTime() - epoch) / 86_400_000;
}

function normalizeHexColor(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^#/, '').trim();
  if (clean.length === 8) return `#${clean.slice(2).toUpperCase()}`;
  if (clean.length === 6) return `#${clean.toUpperCase()}`;
  return undefined;
}

function mapHAlignToUniver(h?: string): number | undefined {
  if (h === 'left') return 1;
  if (h === 'center') return 2;
  if (h === 'right') return 3;
  return undefined;
}

function mapVAlignToUniver(v?: string): number | undefined {
  if (v === 'top') return 1;
  if (v === 'center') return 2;
  if (v === 'bottom') return 3;
  return undefined;
}

function mapHAlignToXlsx(ht?: number): HorizontalAlignment | undefined {
  if (ht === 1) return 'left';
  if (ht === 2) return 'center';
  if (ht === 3) return 'right';
  return undefined;
}

function mapVAlignToXlsx(vt?: number): VerticalAlignment | undefined {
  if (vt === 1) return 'top';
  if (vt === 2) return 'center';
  if (vt === 3) return 'bottom';
  return undefined;
}

function parseA1FreezeRef(ref: string | undefined): { ySplit: number; xSplit: number } | undefined {
  if (!ref) return undefined;
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return undefined;
  let col = 0;
  for (const ch of m[1]!.toUpperCase()) {
    col = col * 26 + (ch.charCodeAt(0) - 64);
  }
  const row = Number(m[2]!);
  const ySplit = Math.max(0, row - 1);
  const xSplit = Math.max(0, col - 1);
  if (ySplit === 0 && xSplit === 0) return undefined;
  return { ySplit, xSplit };
}

export async function xlsxBytesToUniver(
  bytes: Uint8Array,
  id: string,
  name: string,
): Promise<UniverWorkbookData> {
  const wb = await loadWorkbook(fromBuffer(Buffer.from(bytes)));
  const sheetOrder: string[] = [];
  const sheets: Record<string, UniverSheetData> = {};
  const styles: Record<string, UniverStyleData> = {};
  const styleIdCache = new Map<number, string | null>();

  const resolveStyleId = (xfIdx: number): string | undefined => {
    if (xfIdx <= 0) return undefined;
    if (styleIdCache.has(xfIdx)) {
      return styleIdCache.get(xfIdx) ?? undefined;
    }
    const xf = wb.styles.cellXfs[xfIdx];
    if (!xf) {
      styleIdCache.set(xfIdx, null);
      return undefined;
    }

    const uStyle: UniverStyleData = {};
    let hasAny = false;

    const font = xf.fontId !== undefined ? wb.styles.fonts[xf.fontId] : undefined;
    if (font) {
      if (font.name) {
        uStyle.ff = font.name;
        hasAny = true;
      }
      if (font.size) {
        uStyle.fs = font.size;
        hasAny = true;
      }
      if (font.bold) {
        uStyle.bl = 1;
        hasAny = true;
      }
      if (font.italic) {
        uStyle.it = 1;
        hasAny = true;
      }
      if (font.underline && font.underline !== 'none') {
        uStyle.ul = { s: 1 };
        hasAny = true;
      }
      if (font.strike) {
        uStyle.st = { s: 1 };
        hasAny = true;
      }
      if (font.color) {
        const hex = normalizeHexColor(colorToHex(font.color));
        if (hex) {
          uStyle.cl = { rgb: hex };
          hasAny = true;
        }
      }
    }

    const fill = xf.fillId !== undefined ? wb.styles.fills[xf.fillId] : undefined;
    if (fill && fill.kind === 'pattern' && fill.patternType === 'solid' && fill.fgColor) {
      const hex = normalizeHexColor(colorToHex(fill.fgColor));
      if (hex) {
        uStyle.bg = { rgb: hex };
        hasAny = true;
      }
    }

    if (xf.alignment) {
      const ht = mapHAlignToUniver(xf.alignment.horizontal);
      const vt = mapVAlignToUniver(xf.alignment.vertical);
      if (ht !== undefined) {
        uStyle.ht = ht;
        hasAny = true;
      }
      if (vt !== undefined) {
        uStyle.vt = vt;
        hasAny = true;
      }
      if (xf.alignment.wrapText) {
        uStyle.tb = 3;
        hasAny = true;
      }
    }

    if (xf.numFmtId !== undefined && xf.numFmtId > 0) {
      const fmtCode = wb.styles.numFmts.get(xf.numFmtId) ?? builtinFormatCode(xf.numFmtId);
      if (fmtCode && fmtCode !== 'General') {
        uStyle.n = { pattern: fmtCode };
        hasAny = true;
      }
    }

    if (!hasAny) {
      styleIdCache.set(xfIdx, null);
      return undefined;
    }
    const key = `st_${xfIdx}`;
    styles[key] = uStyle;
    styleIdCache.set(xfIdx, key);
    return key;
  };

  let sheetIdx = 0;
  for (const ws of iterWorksheets(wb)) {
    const sid = `sheet_${sheetIdx}`;
    const ref = wb.sheets.find((s) => s.kind === 'worksheet' && s.sheet === ws);
    sheetIdx++;
    sheetOrder.push(sid);

    const cellData: Record<number, Record<number, UniverCellData>> = {};
    let maxRow = 50;
    let maxCol = 20;

    for (const cell of iterCells(ws)) {
      const r = cell.row - 1;
      const c = cell.col - 1;
      if (r + 1 > maxRow) maxRow = r + 1;
      if (c + 1 > maxCol) maxCol = c + 1;

      const styleKey = resolveStyleId(cell.styleId);
      const val = cell.value;
      if (val === null && styleKey === undefined) continue;

      let uCell: UniverCellData = {};
      if (val !== null) {
        if (isFormulaValue(val)) {
          const f = val.formula.startsWith('=') ? val.formula : `=${val.formula}`;
          uCell.f = f;
          if (val.cachedValue !== undefined) {
            uCell.v = typeof val.cachedValue === 'boolean' ? (val.cachedValue ? 1 : 0) : val.cachedValue;
            uCell.t = typeof val.cachedValue === 'number' ? 2 : typeof val.cachedValue === 'boolean' ? 3 : 1;
          }
        } else if (isRichTextValue(val)) {
          uCell = { v: richTextToString(val.runs), t: 1 };
        } else if (isErrorValue(val)) {
          uCell = { v: val.code, t: 1 };
        } else if (val instanceof Date) {
          uCell = { v: dateToExcelSerial(val, wb.date1904), t: 2 };
        } else if (typeof val === 'number') {
          uCell = { v: val, t: 2 };
        } else if (typeof val === 'boolean') {
          uCell = { v: val ? 1 : 0, t: 3 };
        } else if (typeof val === 'string') {
          uCell = { v: val, t: 1 };
        }
      }
      if (styleKey !== undefined) {
        uCell.s = styleKey;
      }
      if (Object.keys(uCell).length > 0) {
        if (cellData[r] === undefined) cellData[r] = {};
        cellData[r][c] = uCell;
      }
    }

    const mergeData: UniverMergeRange[] = getMergedCells(ws).map((m) => ({
      startRow: m.minRow - 1,
      endRow: m.maxRow - 1,
      startColumn: m.minCol - 1,
      endColumn: m.maxCol - 1,
    }));

    const freezePanes = parseA1FreezeRef(getFreezePanes(ws));
    const freeze =
      freezePanes !== undefined
        ? {
            xSplit: freezePanes.xSplit,
            ySplit: freezePanes.ySplit,
            startRow: freezePanes.ySplit,
            startColumn: freezePanes.xSplit,
          }
        : undefined;

    const columnData: Record<number, { w?: number; hd?: number }> = {};
    for (const [colIdx, dim] of ws.columnDimensions.entries()) {
      const endCol = dim.max ?? colIdx;
      for (let col = colIdx; col <= endCol; col++) {
        const entry: { w?: number; hd?: number } = {};
        if (dim.width !== undefined) entry.w = excelColWidthToPx(dim.width);
        if (dim.hidden) entry.hd = 1;
        if (entry.w !== undefined || entry.hd !== undefined) {
          columnData[col - 1] = entry;
        }
      }
    }

    const rowData: Record<number, { h?: number; hd?: number }> = {};
    for (const [rowIdx, dim] of ws.rowDimensions.entries()) {
      const entry: { h?: number; hd?: number } = {};
      if (dim.height !== undefined) entry.h = Math.round(dim.height * 1.333);
      if (dim.hidden) entry.hd = 1;
      if (entry.h !== undefined || entry.hd !== undefined) {
        rowData[rowIdx - 1] = entry;
      }
    }

    const tabColorHex = ws.sheetProperties?.tabColor
      ? normalizeHexColor(colorToHex(ws.sheetProperties.tabColor))
      : undefined;

    sheets[sid] = {
      id: sid,
      name: ws.title,
      ...(ref?.state && ref.state !== 'visible' ? { hidden: 1 } : {}),
      ...(tabColorHex ? { tabColor: tabColorHex } : {}),
      rowCount: Math.max(maxRow + 30, 200),
      columnCount: Math.max(maxCol + 8, 26),
      cellData,
      ...(mergeData.length > 0 ? { mergeData } : {}),
      ...(freeze ? { freeze } : {}),
      ...(Object.keys(columnData).length > 0 ? { columnData } : {}),
      ...(Object.keys(rowData).length > 0 ? { rowData } : {}),
    };
  }

  if (sheetOrder.length === 0) {
    return createBlankWorkbookData(id, name);
  }

  return {
    id,
    name,
    appVersion: '3.0.0-alpha',
    locale: 'zhCN',
    styles,
    sheetOrder,
    sheets,
  };
}

export async function univerToXlsxBytes(data: UniverWorkbookData): Promise<Uint8Array> {
  const wb = createWorkbook();
  const styleTable = data.styles ?? {};

  for (const sid of data.sheetOrder) {
    const s = data.sheets[sid];
    if (!s) continue;
    const ws = addWorksheet(wb, s.name);

    if (s.hidden === 1) {
      setSheetState(wb, s.name, 'hidden');
    }
    if (s.tabColor) {
      const hex = normalizeHexColor(s.tabColor);
      if (hex) setSheetTabColor(ws, rgbColor(hex.slice(1)));
    }

    for (const [rKey, rowObj] of Object.entries(s.cellData ?? {})) {
      const r = Number(rKey) + 1;
      if (!Number.isInteger(r) || r < 1) continue;
      for (const [cKey, cell] of Object.entries(rowObj ?? {})) {
        if (!cell) continue;
        const c = Number(cKey) + 1;
        if (!Number.isInteger(c) || c < 1) continue;

        let createdCell: ReturnType<typeof setCell> | undefined;
        if (cell.f && cell.f.trim().length > 0) {
          let cached: number | string | boolean | undefined;
          if (typeof cell.v === 'number') {
            cached = cell.t === 3 ? cell.v !== 0 : cell.v;
          } else if (typeof cell.v === 'boolean' || typeof cell.v === 'string') {
            cached = cell.v;
          }
          createdCell = setCell(
            ws,
            r,
            c,
            makeFormula(cell.f, cached !== undefined ? { cachedValue: cached } : undefined),
          );
        } else if (cell.v !== undefined && cell.v !== null) {
          let val: CellValue;
          if (cell.t === 3) val = Boolean(cell.v);
          else if (cell.t === 2 && typeof cell.v === 'number') val = cell.v;
          else val = String(cell.v);
          createdCell = setCell(ws, r, c, val);
        }

        const resolvedStyle: UniverStyleData | undefined =
          typeof cell.s === 'string'
            ? styleTable[cell.s]
            : cell.s && typeof cell.s === 'object'
              ? cell.s
              : undefined;

        if (resolvedStyle) {
          const targetCell = createdCell ?? setCell(ws, r, c, null);
          const fontHex = normalizeHexColor(resolvedStyle.cl?.rgb);
          if (
            resolvedStyle.ff ||
            resolvedStyle.fs !== undefined ||
            resolvedStyle.bl === 1 ||
            resolvedStyle.it === 1 ||
            resolvedStyle.ul?.s === 1 ||
            resolvedStyle.st?.s === 1 ||
            fontHex
          ) {
            setCellFont(
              wb,
              targetCell,
              makeFont({
                ...(resolvedStyle.ff ? { name: resolvedStyle.ff } : {}),
                ...(resolvedStyle.fs !== undefined ? { size: resolvedStyle.fs } : {}),
                ...(resolvedStyle.bl === 1 ? { bold: true } : {}),
                ...(resolvedStyle.it === 1 ? { italic: true } : {}),
                ...(resolvedStyle.ul?.s === 1 ? { underline: 'single' } : {}),
                ...(resolvedStyle.st?.s === 1 ? { strike: true } : {}),
                ...(fontHex ? { color: rgbColor(fontHex.slice(1)) } : {}),
              }),
            );
          }

          const bgHex = normalizeHexColor(resolvedStyle.bg?.rgb);
          if (bgHex) {
            setCellBackgroundColor(wb, targetCell, rgbColor(bgHex.slice(1)));
          }

          const h = mapHAlignToXlsx(resolvedStyle.ht);
          const v = mapVAlignToXlsx(resolvedStyle.vt);
          const wrap = resolvedStyle.tb === 3;
          if (h || v || wrap) {
            setCellAlignment(
              wb,
              targetCell,
              makeAlignment({
                ...(h ? { horizontal: h } : {}),
                ...(v ? { vertical: v } : {}),
                ...(wrap ? { wrapText: true } : {}),
              }),
            );
          }

          if (resolvedStyle.n?.pattern && resolvedStyle.n.pattern !== 'General') {
            setCellNumberFormat(wb, targetCell, resolvedStyle.n.pattern);
          }
        }
      }
    }

    for (const m of s.mergeData ?? []) {
      mergeCells(ws, {
        minRow: m.startRow + 1,
        maxRow: m.endRow + 1,
        minCol: m.startColumn + 1,
        maxCol: m.endColumn + 1,
      });
    }

    if (s.freeze && (s.freeze.ySplit > 0 || s.freeze.xSplit > 0)) {
      setFreezePanes(ws, { rows: s.freeze.ySplit, cols: s.freeze.xSplit });
    }

    for (const [cKey, dim] of Object.entries(s.columnData ?? {})) {
      if (dim?.w !== undefined) setColumnWidth(ws, Number(cKey) + 1, pxToExcelColWidth(dim.w));
    }
    for (const [rKey, dim] of Object.entries(s.rowData ?? {})) {
      if (dim?.h !== undefined) setRowHeight(ws, Number(rKey) + 1, Number((dim.h / 1.333).toFixed(2)));
    }
  }

  return workbookToBytes(wb);
}
