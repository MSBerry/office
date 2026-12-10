/**
 * S0 原型转换器：@office-kit/xlsx <-> Univer IWorkbookData（用于 S0 #3 大表性能 & S0 #5 公式往返）。
 * 正式版将在 S1/S2 迁移并完善至 src/sheets-io/。
 */
import { loadWorkbook, workbookToBytes } from '@office-kit/xlsx/io';
import { fromBuffer } from '@office-kit/xlsx/node';
import { createWorkbook, addWorksheet, iterWorksheets } from '@office-kit/xlsx/workbook';
import {
  iterCells,
  getMergedCells,
  getFreezePanes,
  setCell,
  mergeCells,
  setColumnWidth,
  setRowHeight,
  setFreezePanes,
} from '@office-kit/xlsx/worksheet';
import {
  isFormulaValue,
  isRichTextValue,
  isErrorValue,
  makeFormula,
  richTextToString,
  type CellValue,
} from '@office-kit/xlsx/cell';

// Univer CellValueType: 1=STRING, 2=NUMBER, 3=BOOLEAN, 4=FORCE_STRING
export interface UniverCellData {
  v?: string | number | boolean | null;
  t?: number;
  f?: string | null;
}

export interface UniverMerge {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

export interface UniverSheetData {
  id: string;
  name: string;
  rowCount: number;
  columnCount: number;
  cellData: Record<number, Record<number, UniverCellData>>;
  mergeData?: UniverMerge[];
  freeze?: { xSplit: number; ySplit: number; startRow: number; startColumn: number };
  columnData?: Record<number, { w?: number }>;
  rowData?: Record<number, { h?: number }>;
}

export interface UniverWorkbookData {
  id: string;
  name: string;
  appVersion: string;
  locale: string;
  styles: Record<string, unknown>;
  sheetOrder: string[];
  sheets: Record<string, UniverSheetData>;
}

/** Excel 列宽（字符数）换算为像素：近似 Excel 96 DPI Calibri/宋体宽度，再留中文余量 */
export function excelColWidthToPx(chars: number): number {
  return Math.max(24, Math.round(chars * 7.8 + 12));
}

export function pxToExcelColWidth(px: number): number {
  return Math.max(2, Number(((px - 12) / 7.8).toFixed(2)));
}

function dateToExcelSerial(d: Date): number {
  const epoch = Date.UTC(1899, 11, 30);
  return (d.getTime() - epoch) / 86_400_000;
}

export async function xlsxBufferToUniver(buf: Buffer | Uint8Array, id: string, name: string): Promise<UniverWorkbookData> {
  const wb = await loadWorkbook(fromBuffer(Buffer.from(buf)));
  const sheetOrder: string[] = [];
  const sheets: Record<string, UniverSheetData> = {};

  let idx = 0;
  for (const ws of iterWorksheets(wb)) {
    const sid = `sheet_${idx++}`;
    sheetOrder.push(sid);
    const cellData: Record<number, Record<number, UniverCellData>> = {};
    let maxRow = 50;
    let maxCol = 20;

    for (const cell of iterCells(ws)) {
      const r = cell.row - 1;
      const c = cell.col - 1;
      if (r + 1 > maxRow) maxRow = r + 1;
      if (c + 1 > maxCol) maxCol = c + 1;
      const val = cell.value;
      if (val === null) continue;

      let uCell: UniverCellData | undefined;
      if (isFormulaValue(val)) {
        const f = val.formula.startsWith('=') ? val.formula : `=${val.formula}`;
        uCell = { f };
        if (val.cachedValue !== undefined) {
          uCell.v = val.cachedValue;
          uCell.t = typeof val.cachedValue === 'number' ? 2 : typeof val.cachedValue === 'boolean' ? 3 : 1;
        }
      } else if (isRichTextValue(val)) {
        uCell = { v: richTextToString(val.runs), t: 1 };
      } else if (isErrorValue(val)) {
        uCell = { v: val.code, t: 1 };
      } else if (val instanceof Date) {
        uCell = { v: dateToExcelSerial(val), t: 2 };
      } else if (typeof val === 'number') {
        uCell = { v: val, t: 2 };
      } else if (typeof val === 'boolean') {
        uCell = { v: val ? 1 : 0, t: 3 };
      } else if (typeof val === 'string') {
        uCell = { v: val, t: 1 };
      }
      if (uCell) {
        if (!cellData[r]) cellData[r] = {};
        cellData[r][c] = uCell;
      }
    }

    const mergeData: UniverMerge[] = getMergedCells(ws).map((m) => ({
      startRow: m.minRow - 1,
      endRow: m.maxRow - 1,
      startColumn: m.minCol - 1,
      endColumn: m.maxCol - 1,
    }));

    const freezePanes = getFreezePanes(ws);
    const freeze =
      freezePanes && (freezePanes.row > 0 || freezePanes.col > 0)
        ? {
            xSplit: freezePanes.col,
            ySplit: freezePanes.row,
            startRow: freezePanes.row,
            startColumn: freezePanes.col,
          }
        : undefined;

    const columnData: Record<number, { w?: number }> = {};
    for (const [colIdx, dim] of ws.columnDimensions.entries()) {
      if (dim.width !== undefined) {
        columnData[colIdx - 1] = { w: excelColWidthToPx(dim.width) };
      }
    }

    const rowData: Record<number, { h?: number }> = {};
    for (const [rowIdx, dim] of ws.rowDimensions.entries()) {
      if (dim.height !== undefined) {
        rowData[rowIdx - 1] = { h: Math.round(dim.height * 1.333) };
      }
    }

    sheets[sid] = {
      id: sid,
      name: ws.title,
      rowCount: Math.max(maxRow + 20, 100),
      columnCount: Math.max(maxCol + 6, 26),
      cellData,
      mergeData,
      ...(freeze ? { freeze } : {}),
      columnData,
      rowData,
    };
  }

  return {
    id,
    name,
    appVersion: '3.0.0-alpha',
    locale: 'zhCN',
    styles: {},
    sheetOrder,
    sheets,
  };
}

export async function univerToXlsxBytes(data: UniverWorkbookData): Promise<Uint8Array> {
  const wb = createWorkbook({ empty: true });
  for (const sid of data.sheetOrder) {
    const s = data.sheets[sid];
    if (!s) continue;
    const ws = addWorksheet(wb, s.name);

    for (const [rKey, rowObj] of Object.entries(s.cellData ?? {})) {
      const r = Number(rKey) + 1;
      for (const [cKey, cell] of Object.entries(rowObj ?? {})) {
        if (!cell) continue;
        const c = Number(cKey) + 1;
        if (cell.f && cell.f.trim().length > 0) {
          let cached: number | string | boolean | undefined;
          if (typeof cell.v === 'number') {
            cached = cell.t === 3 ? cell.v !== 0 : cell.v;
          } else if (typeof cell.v === 'boolean' || typeof cell.v === 'string') {
            cached = cell.v;
          }
          setCell(ws, r, c, makeFormula(cell.f, cached !== undefined ? { cachedValue: cached } : undefined));
        } else if (cell.v !== undefined && cell.v !== null) {
          let val: CellValue;
          if (cell.t === 3) val = Boolean(cell.v);
          else if (cell.t === 2 && typeof cell.v === 'number') val = cell.v;
          else val = String(cell.v);
          setCell(ws, r, c, val);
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
      setFreezePanes(ws, s.freeze.ySplit, s.freeze.xSplit);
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
