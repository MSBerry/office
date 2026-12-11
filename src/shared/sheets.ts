/**
 * 表格 I/O 与 Univer 快照共享类型（纯 TypeScript，主进程、任务进程、渲染进程三方共用）。
 */

export type SheetSourceFormat = 'xlsx' | 'csv' | 'tsv';
export type CsvEncoding = 'utf-8-bom' | 'utf-8' | 'gb18030';

export type SheetPaperSize = 'A4' | 'A3' | 'Letter';
export type SheetPrintOrientation = 'portrait' | 'landscape';
export type SheetPrintScale = 'actual' | 'fit-width' | 'fit-page';
export type SheetPrintScope = 'active-sheet' | 'all-sheets';

export interface SheetPrintOptions {
  scope: SheetPrintScope;
  /** scope === 'active-sheet' 时指定要打印/导出的工作表 ID（缺省取第一个可见工作表） */
  sheetId?: string;
  paperSize: SheetPaperSize;
  orientation: SheetPrintOrientation;
  scale: SheetPrintScale;
  /** 无显式边框的单元格是否显示浅灰网格线 */
  showGridlines: boolean;
  /** 是否显示 A/B/C 列标与 1/2/3 行号 */
  showRowColHeaders: boolean;
  /** 每页顶部重复打印的标题行数（0 表示不重复） */
  repeatHeaderRows: number;
  /** 页边距（毫米，默认 10mm） */
  marginMm?: number;
  /** 是否在每个工作表顶部打印工作表名称 */
  showSheetTitle?: boolean;
}

export const DEFAULT_SHEET_PRINT_OPTIONS: SheetPrintOptions = {
  scope: 'active-sheet',
  paperSize: 'A4',
  orientation: 'landscape',
  scale: 'fit-width',
  showGridlines: true,
  showRowColHeaders: false,
  repeatHeaderRows: 0,
  marginMm: 10,
  showSheetTitle: false,
};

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

export interface UniverTextRotation {
  a: number;
  v?: number;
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
  tr?: UniverTextRotation | null;
  n?: { pattern: string } | null;
}

export interface UniverHyperlinkCustomRange {
  rangeId: string;
  rangeType: number; // 0 = CustomRangeType.HYPERLINK
  startIndex: number;
  endIndex: number;
  properties?: {
    url?: string;
    tooltip?: string;
    refId?: string;
  };
}

export interface UniverDocumentData {
  id: string;
  body?: {
    dataStream: string;
    customRanges?: UniverHyperlinkCustomRange[];
    paragraphs?: Array<{ startIndex: number }>;
    sectionBreaks?: Array<{ startIndex: number }>;
  };
  documentStyle?: Record<string, unknown>;
}

/** Univer CellValueType: 1=STRING, 2=NUMBER, 3=BOOLEAN, 4=FORCE_STRING */
export interface UniverCellData {
  v?: string | number | boolean | null;
  t?: number;
  f?: string | null;
  s?: string | UniverStyleData | null;
  p?: UniverDocumentData | null;
}

export interface UniverResourceEntry {
  name: string;
  data: string;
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
  showGridlines?: number; // 0=隐藏网格线, 1=显示网格线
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
  resources?: UniverResourceEntry[];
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
        showGridlines: 1,
        rowCount: 200,
        columnCount: 26,
        defaultColumnWidth: 88,
        defaultRowHeight: 24,
        cellData: {},
      },
    },
  };
}

/**
 * 检查将当前工作簿保存为 CSV/TSV 是否会丢失信息（设计 §5：多工作表、公式、合并单元格或自定义样式）。
 */
export function inspectCsvLossyContent(workbook: UniverWorkbookData): { lossy: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (workbook.sheetOrder.length > 1) {
    reasons.push(`共 ${workbook.sheetOrder.length} 个工作表（CSV 仅保存第一个工作表）`);
  }
  let hasFormula = false;
  let hasMerge = false;
  let hasStyle = false;

  for (const sid of workbook.sheetOrder) {
    const sheet = workbook.sheets[sid];
    if (!sheet) continue;
    if ((sheet.mergeData?.length ?? 0) > 0) hasMerge = true;
    for (const rowObj of Object.values(sheet.cellData ?? {})) {
      for (const cell of Object.values(rowObj ?? {})) {
        if (!cell) continue;
        if (cell.f && cell.f.trim() !== '') hasFormula = true;
        if (cell.s !== undefined && cell.s !== null) hasStyle = true;
        if (hasFormula && hasStyle) break;
      }
      if (hasFormula && hasStyle) break;
    }
  }

  if (hasFormula) reasons.push('公式（CSV 仅保留当前值）');
  if (hasMerge) reasons.push('合并单元格');
  if (hasStyle) reasons.push('字体、颜色、边框等单元格样式');

  return { lossy: reasons.length > 0, reasons };
}
