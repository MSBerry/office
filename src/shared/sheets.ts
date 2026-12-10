/**
 * 表格 I/O 与 Univer 快照共享类型（纯 TypeScript，主进程、任务进程、渲染进程三方共用）。
 */

export type SheetSourceFormat = 'xlsx' | 'csv' | 'tsv';
export type CsvEncoding = 'utf-8-bom' | 'utf-8' | 'gb18030';

export interface SheetScanResult {
  kind: 'ok' | 'encrypted' | 'corrupt';
  /** 检出的未完整支持编辑的 OOXML 原生特性名称（用于打开提示与覆盖前防误删弹窗）。 */
  features: string[];
}

export interface UniverColorStyle {
  rgb?: string | null;
}

export interface UniverBorderSide {
  s: number;
  cl: UniverColorStyle;
}

export interface UniverBorderData {
  t?: UniverBorderSide | null;
  b?: UniverBorderSide | null;
  l?: UniverBorderSide | null;
  r?: UniverBorderSide | null;
}

export interface UniverStyleData {
  ff?: string | null;
  fs?: number;
  it?: number;
  bl?: number;
  ul?: { s: number };
  st?: { s: number };
  bg?: UniverColorStyle | null;
  cl?: UniverColorStyle | null;
  bd?: UniverBorderData | null;
  ht?: number;
  vt?: number;
  tb?: number;
  n?: { pattern: string } | null;
}

/** Univer CellValueType: 1=STRING, 2=NUMBER, 3=BOOLEAN, 4=FORCE_STRING */
export interface UniverCellData {
  v?: string | number | boolean | null;
  t?: number;
  f?: string | null;
  s?: string | UniverStyleData | null;
}

export interface UniverMergeRange {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

export interface UniverFreeze {
  xSplit: number;
  ySplit: number;
  startRow: number;
  startColumn: number;
}

export interface UniverSheetData {
  id: string;
  name: string;
  hidden?: number;
  tabColor?: string;
  rowCount: number;
  columnCount: number;
  defaultColumnWidth?: number;
  defaultRowHeight?: number;
  cellData: Record<number, Record<number, UniverCellData>>;
  mergeData?: UniverMergeRange[];
  freeze?: UniverFreeze;
  columnData?: Record<number, { w?: number; hd?: number }>;
  rowData?: Record<number, { h?: number; hd?: number }>;
}

export interface UniverWorkbookData {
  id: string;
  name: string;
  appVersion: string;
  locale: string;
  styles: Record<string, UniverStyleData>;
  sheetOrder: string[];
  sheets: Record<string, UniverSheetData>;
}

export function createBlankWorkbookData(id: string, name: string): UniverWorkbookData {
  const sheetId = 'sheet_0';
  return {
    id,
    name,
    appVersion: '3.0.0-alpha',
    locale: 'zhCN',
    styles: {},
    sheetOrder: [sheetId],
    sheets: {
      [sheetId]: {
        id: sheetId,
        name: 'Sheet1',
        rowCount: 200,
        columnCount: 26,
        defaultColumnWidth: 88,
        defaultRowHeight: 24,
        cellData: {},
      },
    },
  };
}
