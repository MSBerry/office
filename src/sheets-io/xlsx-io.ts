/**
 * .xlsx <-> Univer IWorkbookData 高保真双向转换（S2：基于 @office-kit/xlsx@0.28.0 + style-map.ts）。
 * 完整覆盖：多工作表、隐藏状态、标签色、网格线开关、全部基础值/日期/错误值/富文本、公式串+缓存值（含错误缓存值）、
 * 主题色 theme+tint、索引色、4 边 13 种边框、对齐/换行/文本旋转、数字格式、合并单元格、冻结窗格、隐藏行列与列宽行高。
 */
import { loadWorkbook, workbookToBytes } from '@office-kit/xlsx/io';
import { fromBuffer } from '@office-kit/xlsx/node';
import { addWorksheet, createWorkbook, iterWorksheets, setSheetState } from '@office-kit/xlsx/workbook';
import {
  getFreezePanes,
  getMergedCells,
  hideColumn,
  hideRow,
  iterCells,
  makeSheetView,
  mergeCells,
  setCell,
  setColumnWidth,
  setDefaultColumnWidth,
  setDefaultRowHeight,
  setFreezePanes,
  setRowHeight,
  setSheetTabColor,
} from '@office-kit/xlsx/worksheet';
import {
  isErrorValue,
  isFormulaValue,
  isRichTextValue,
  makeErrorValue,
  makeFormula,
  richTextToString,
  type CellValue,
  type ExcelErrorCode,
} from '@office-kit/xlsx/cell';
import {
  builtinFormatCode,
  makeAlignment,
  makeFont,
  rgbColor,
  setCellAlignment,
  setCellBackgroundColor,
  setCellBorder,
  setCellFont,
  setCellNumberFormat,
  type HorizontalAlignment,
  type VerticalAlignment,
} from '@office-kit/xlsx/styles';
import {
  extractThemePalette,
  normalizeHex6,
  resolveXlsxColor,
  univerBorderToXlsx,
  univerTextRotationToXlsx,
  xlsxBorderToUniver,
  xlsxTextRotationToUniver,
} from './style-map.ts';
import {
  applyResourcesToWorksheet,
  collectWorksheetResources,
  createResourceBuckets,
  extractHyperlinkFromCell,
  finalizeResourceEntries,
  writeCellHyperlinkToWorksheet,
} from './resources-map.ts';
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

const EXCEL_ERROR_RE = /^#[A-Z0-9/!]+[?!]?$/;

function isExcelErrorText(v: unknown): v is ExcelErrorCode {
  return typeof v === 'string' && EXCEL_ERROR_RE.test(v);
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
  const themePalette = extractThemePalette(bytes);
  const wb = await loadWorkbook(fromBuffer(Buffer.from(bytes)));
  const sheetOrder: string[] = [];
  const sheets: Record<string, UniverSheetData> = {};
  const styles: Record<string, UniverStyleData> = {};
  const styleIdCache = new Map<number, string | null>();
  const resourceBuckets = createResourceBuckets();
  let fallbackDateStyleKey: string | undefined;

  const ensureFallbackDateStyle = (): string => {
    if (!fallbackDateStyleKey) {
      fallbackDateStyleKey = 'st_date_default';
      styles[fallbackDateStyleKey] = { n: { pattern: 'yyyy-mm-dd' } };
    }
    return fallbackDateStyleKey;
  };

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
      const fontHex = resolveXlsxColor(font.color, themePalette);
      if (fontHex) {
        uStyle.cl = { rgb: fontHex };
        hasAny = true;
      }
    }

    const fill = xf.fillId !== undefined ? wb.styles.fills[xf.fillId] : undefined;
    if (fill && fill.kind === 'pattern' && fill.patternType === 'solid') {
      const bgHex = resolveXlsxColor(fill.fgColor, themePalette);
      if (bgHex) {
        uStyle.bg = { rgb: bgHex };
        hasAny = true;
      }
    }

    const border = xf.borderId !== undefined ? wb.styles.borders[xf.borderId] : undefined;
    const uBorder = xlsxBorderToUniver(border, themePalette);
    if (uBorder) {
      uStyle.bd = uBorder;
      hasAny = true;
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
      const tr = xlsxTextRotationToUniver(xf.alignment.textRotation);
      if (tr) {
        uStyle.tr = tr;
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

      let styleKey = resolveStyleId(cell.styleId);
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
          if (styleKey === undefined) {
            styleKey = ensureFallbackDateStyle();
          }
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

    const tabColorHex = resolveXlsxColor(ws.sheetProperties?.tabColor, themePalette);
    const primaryView = ws.views[0];
    const showGridlines = primaryView?.showGridLines === false ? 0 : 1;

    // 收集该工作表的筛选、数据验证、条件格式、批注与超链接（S3）
    collectWorksheetResources(wb, ws, sid, cellData, themePalette, resourceBuckets);

    sheets[sid] = {
      id: sid,
      name: ws.title,
      showGridlines,
      ...(ref?.state && ref.state !== 'visible' ? { hidden: 1 } : {}),
      ...(tabColorHex ? { tabColor: tabColorHex } : {}),
      ...(ws.defaultColumnWidth !== undefined
        ? { defaultColumnWidth: excelColWidthToPx(ws.defaultColumnWidth) }
        : {}),
      ...(ws.defaultRowHeight !== undefined
        ? { defaultRowHeight: Math.round(ws.defaultRowHeight * 1.333) }
        : {}),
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

  const resources = finalizeResourceEntries(resourceBuckets);

  return {
    id,
    name,
    appVersion: '3.0.0-alpha',
    locale: 'zhCN',
    styles,
    sheetOrder,
    sheets,
    ...(resources.length > 0 ? { resources } : {}),
  };
}

export async function univerToXlsxBytes(data: UniverWorkbookData): Promise<Uint8Array> {
  const wb = createWorkbook();
  const styleTable = data.styles ?? {};
  // S5 性能优化：缓存 styleKey -> OOXML styleId，避免 10 万单元格大表重复执行 50 万次样式写入
  const styleIdCache = new Map<string, number>();

  const applyUniverStyleToCell = (
    targetCell: ReturnType<typeof setCell>,
    styleRef: string | UniverStyleData | null | undefined,
  ): void => {
    if (!styleRef) return;
    let cacheKey: string | undefined;
    let resolvedStyle: UniverStyleData | undefined;
    if (typeof styleRef === 'string') {
      const cached = styleIdCache.get(styleRef);
      if (cached !== undefined) {
        targetCell.styleId = cached;
        return;
      }
      resolvedStyle = styleTable[styleRef];
      cacheKey = styleRef;
    } else if (typeof styleRef === 'object') {
      resolvedStyle = styleRef;
      const inlineKey = `inline:${JSON.stringify(styleRef)}`;
      const cached = styleIdCache.get(inlineKey);
      if (cached !== undefined) {
        targetCell.styleId = cached;
        return;
      }
      cacheKey = inlineKey;
    }
    if (!resolvedStyle) return;

    const fontHex = normalizeHex6(resolvedStyle.cl?.rgb);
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

    const bgHex = normalizeHex6(resolvedStyle.bg?.rgb);
    if (bgHex) {
      setCellBackgroundColor(wb, targetCell, rgbColor(bgHex.slice(1)));
    }

    const border = univerBorderToXlsx(resolvedStyle.bd);
    if (border) {
      setCellBorder(wb, targetCell, border);
    }

    const h = mapHAlignToXlsx(resolvedStyle.ht);
    const v = mapVAlignToXlsx(resolvedStyle.vt);
    const wrap = resolvedStyle.tb === 3;
    const textRotation = univerTextRotationToXlsx(resolvedStyle.tr);
    if (h || v || wrap || textRotation !== undefined) {
      setCellAlignment(
        wb,
        targetCell,
        makeAlignment({
          ...(h ? { horizontal: h } : {}),
          ...(v ? { vertical: v } : {}),
          ...(wrap ? { wrapText: true } : {}),
          ...(textRotation !== undefined ? { textRotation } : {}),
        }),
      );
    }

    if (resolvedStyle.n?.pattern && resolvedStyle.n.pattern !== 'General') {
      setCellNumberFormat(wb, targetCell, resolvedStyle.n.pattern);
    }

    if (cacheKey !== undefined) {
      styleIdCache.set(cacheKey, targetCell.styleId);
    }
  };

  for (const sid of data.sheetOrder) {
    const s = data.sheets[sid];
    if (!s) continue;
    const ws = addWorksheet(wb, s.name);

    if (s.hidden === 1) {
      setSheetState(wb, s.name, 'hidden');
    }
    if (s.tabColor) {
      const hex = normalizeHex6(s.tabColor);
      if (hex) setSheetTabColor(ws, rgbColor(hex.slice(1)));
    }
    if (s.defaultColumnWidth !== undefined && s.defaultColumnWidth > 0) {
      setDefaultColumnWidth(ws, pxToExcelColWidth(s.defaultColumnWidth));
    }
    if (s.defaultRowHeight !== undefined && s.defaultRowHeight > 0) {
      setDefaultRowHeight(ws, Number((s.defaultRowHeight / 1.333).toFixed(2)));
    }
    if (s.showGridlines === 0) {
      ws.views.push(makeSheetView({ showGridLines: false }));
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
          let cachedValueType: 'error' | undefined;
          if (typeof cell.v === 'number') {
            cached = cell.t === 3 ? cell.v !== 0 : cell.v;
          } else if (typeof cell.v === 'boolean') {
            cached = cell.v;
          } else if (typeof cell.v === 'string') {
            cached = cell.v;
            if (isExcelErrorText(cell.v)) cachedValueType = 'error';
          }
          createdCell = setCell(
            ws,
            r,
            c,
            makeFormula(
              cell.f,
              cached !== undefined ? { cachedValue: cached, ...(cachedValueType ? { cachedValueType } : {}) } : undefined,
            ),
          );
        } else if (cell.v !== undefined && cell.v !== null) {
          let val: CellValue;
          if (cell.t === 3 || typeof cell.v === 'boolean') val = Boolean(cell.v);
          else if (typeof cell.v === 'number' && cell.t !== 4) val = cell.v;
          else if (isExcelErrorText(cell.v)) val = makeErrorValue(cell.v);
          else val = String(cell.v);
          createdCell = setCell(ws, r, c, val);
        } else if (cell.p?.body?.dataStream) {
          const link = extractHyperlinkFromCell(cell);
          const plainText = link?.display ?? cell.p.body.dataStream.replace(/\r?\n$/, '');
          if (plainText !== '') {
            createdCell = setCell(ws, r, c, plainText);
          }
        }

        if (cell.p?.body?.customRanges?.length) {
          writeCellHyperlinkToWorksheet(ws, r - 1, c - 1, cell);
        }

        if (cell.s !== undefined && cell.s !== null) {
          const hasStyle =
            typeof cell.s === 'string' ? styleTable[cell.s] !== undefined : typeof cell.s === 'object';
          if (hasStyle) {
            const targetCell = createdCell ?? setCell(ws, r, c, null);
            applyUniverStyleToCell(targetCell, cell.s);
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
      const col = Number(cKey) + 1;
      if (dim?.w !== undefined) setColumnWidth(ws, col, pxToExcelColWidth(dim.w));
      if (dim?.hd === 1) hideColumn(ws, col);
    }
    for (const [rKey, dim] of Object.entries(s.rowData ?? {})) {
      const row = Number(rKey) + 1;
      if (dim?.h !== undefined) setRowHeight(ws, row, Number((dim.h / 1.333).toFixed(2)));
      if (dim?.hd === 1) hideRow(ws, row);
    }

    // 回写筛选、数据验证、条件格式与批注（S3）
    applyResourcesToWorksheet(wb, ws, sid, data.resources);
  }

  return workbookToBytes(wb);
}
