/**
 * 表格打印与导出矢量 PDF 的 HTML/CSS 排版引擎（S4 生产实现，纯函数无 Electron 依赖）。
 * 将 Univer IWorkbookData 转为高保真、支持分页与重复标题行的打印 HTML，交由 Electron
 * `webContents.print()`（真机打印）或 `webContents.printToPDF()`（矢量 PDF 导出）。
 */
import {
  DEFAULT_SHEET_PRINT_OPTIONS,
  type SheetPaperSize,
  type SheetPrintOptions,
  type UniverBorderSide,
  type UniverCellData,
  type UniverSheetData,
  type UniverStyleData,
  type UniverWorkbookData,
} from '../shared/sheets.ts';

const PX_PER_MM = 96 / 25.4;

const PAPER_MM: Record<SheetPaperSize, { width: number; height: number }> = {
  A4: { width: 210, height: 297 },
  A3: { width: 297, height: 420 },
  Letter: { width: 215.9, height: 279.4 },
};

export interface BuiltSheetPrintDocument {
  html: string;
  sheetCount: number;
  paperSize: SheetPaperSize;
  landscape: boolean;
  marginMm: number;
}

export function colIndexToLetters(col0: number): string {
  let n = col0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeColor(rgb?: string | null): string | undefined {
  if (!rgb) return undefined;
  const clean = rgb.trim().replace(/^#/, '');
  if (clean.length === 8 && /^[0-9a-fA-F]{8}$/.test(clean)) return `#${clean.slice(2)}`;
  if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) return `#${clean}`;
  if (clean.length === 3 && /^[0-9a-fA-F]{3}$/.test(clean)) return `#${clean}`;
  return undefined;
}

function borderSideToCss(side: UniverBorderSide | null | undefined): string | undefined {
  if (!side || !side.s) return undefined;
  const color = normalizeColor(side.cl?.rgb) ?? '#000000';
  switch (side.s) {
    case 1: // thin
      return `1px solid ${color}`;
    case 2: // hair
      return `0.5px solid ${color}`;
    case 3: // dotted
      return `1px dotted ${color}`;
    case 4: // dashed
    case 5: // dashDot
    case 6: // dashDotDot
      return `1px dashed ${color}`;
    case 7: // double
      return `3px double ${color}`;
    case 8: // medium
      return `2px solid ${color}`;
    case 9: // mediumDashed
    case 10: // mediumDashDot
    case 11: // mediumDashDotDot
    case 12: // slantDashDot
      return `2px dashed ${color}`;
    case 13: // thick
      return `3px solid ${color}`;
    default:
      return `1px solid ${color}`;
  }
}

function excelSerialToDateParts(serial: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  // Excel 1900 序列号（与 xlsx-io.ts 使用的 1899-12-30 UTC 基准一致）
  const ms = Math.round(serial * 86_400_000);
  const d = new Date(Date.UTC(1899, 11, 30) + ms);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
  };
}

function looksLikeDatePattern(pattern: string): boolean {
  // 去掉引号内文字和括号内区域码（如 [$-409]）
  const stripped = pattern.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
  if (/[#0%?]/.test(stripped)) return false;
  return /[ymdYMD年月日]|h:mm|hh:mm/i.test(stripped);
}

function formatDateByPattern(serial: number, pattern: string): string {
  const p = excelSerialToDateParts(serial);
  const pad2 = (n: number): string => String(n).padStart(2, '0');
  const hasTime = /h{1,2}\s*:/i.test(pattern);
  const hasChinese = /[年月日]/.test(pattern);
  const usesSlash = pattern.includes('/');

  const datePart = hasChinese
    ? `${p.year}年${pad2(p.month)}月${pad2(p.day)}日`
    : usesSlash
      ? `${p.year}/${pad2(p.month)}/${pad2(p.day)}`
      : `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;

  if (!hasTime) return datePart;
  const hasSec = /:s{1,2}/i.test(pattern);
  const timePart = hasSec ? `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` : `${pad2(p.hour)}:${pad2(p.minute)}`;
  return `${datePart} ${timePart}`;
}

function countDecimals(section: string): number {
  const dotIdx = section.indexOf('.');
  if (dotIdx < 0) return 0;
  let count = 0;
  for (let i = dotIdx + 1; i < section.length; i++) {
    const ch = section[i]!;
    if (ch === '0' || ch === '#' || ch === '?') count++;
    else break;
  }
  return Math.min(count, 6);
}

function cleanGeneralNumber(val: number): string {
  if (!Number.isFinite(val)) return String(val);
  if (Object.is(val, -0)) return '0';
  // 消除类似 0.1 + 0.2 = 0.30000000000000004 的浮点尾差
  return String(Number(val.toPrecision(12)));
}

const NUMBER_FORMAT_CACHE = new Map<string, Intl.NumberFormat>();

function getNumberFormatter(useGrouping: boolean, minFrac: number, maxFrac: number): Intl.NumberFormat {
  const key = `${useGrouping ? 1 : 0}:${minFrac}:${maxFrac}`;
  let fmt = NUMBER_FORMAT_CACHE.get(key);
  if (fmt === undefined) {
    fmt = new Intl.NumberFormat('zh-CN', {
      useGrouping,
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac,
    });
    NUMBER_FORMAT_CACHE.set(key, fmt);
  }
  return fmt;
}

/** 根据数字格式串（OOXML numFmt pattern）将数值格式化为打印可读字符串。 */
export function formatNumericValue(val: number, pattern?: string): string {
  if (!Number.isFinite(val)) return String(val);
  if (!pattern || pattern === 'General' || pattern === '@') {
    return cleanGeneralNumber(val);
  }
  const primary = pattern.split(';')[0] ?? pattern;

  if (looksLikeDatePattern(primary) && val >= 0 && val < 2_958_466) {
    return formatDateByPattern(val, primary);
  }

  const decimals = countDecimals(primary);
  const useGrouping = primary.includes(',');

  if (primary.includes('%')) {
    const pct = val * 100;
    const formatted = getNumberFormatter(useGrouping, decimals, decimals).format(pct);
    return `${formatted}%`;
  }

  // 识别常见货币前缀（¥ / ￥ / $ / € / £）
  const currencyMatch = /["']?([¥￥$€£])["']?/.exec(primary);
  if (currencyMatch?.[1]) {
    const sym = currencyMatch[1];
    const absText = getNumberFormatter(true, decimals, decimals).format(Math.abs(val));
    return val < 0 ? `-${sym}${absText}` : `${sym}${absText}`;
  }

  if (useGrouping || primary.includes('0')) {
    const maxFrac = Math.max(decimals, primary.includes('#') && decimals === 0 ? 0 : decimals);
    return getNumberFormatter(useGrouping, decimals, maxFrac).format(val);
  }

  return cleanGeneralNumber(val);
}

function resolveStyle(
  workbook: UniverWorkbookData,
  styleRef: string | UniverStyleData | null | undefined,
): UniverStyleData | undefined {
  if (!styleRef) return undefined;
  if (typeof styleRef === 'string') return workbook.styles?.[styleRef];
  return styleRef;
}

/** 提取单元格最终可展示文本（优先富文本，其次缓存值/原值，按数字格式渲染）。 */
export function formatCellText(cell: UniverCellData | undefined, style?: UniverStyleData): string {
  if (!cell) return '';
  if (cell.p?.body?.dataStream) {
    const raw = cell.p.body.dataStream.replace(/\r\n$/, '').replace(/\r$/, '');
    if (raw !== '') return raw;
  }
  const v = cell.v;
  if (v === undefined || v === null) {
    return cell.f ? cell.f : '';
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') {
    if (cell.t === 3) return v ? 'TRUE' : 'FALSE';
    return formatNumericValue(v, style?.n?.pattern);
  }
  return String(v);
}

interface SheetBounds {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

function hasVisibleContent(cell: UniverCellData | undefined, style: UniverStyleData | undefined): boolean {
  if (!cell) return false;
  if (cell.v !== undefined && cell.v !== null && cell.v !== '') return true;
  if (cell.f && cell.f.trim() !== '') return true;
  if (cell.p?.body?.dataStream && cell.p.body.dataStream.replace(/[\r\n]/g, '') !== '') return true;
  if (style?.bg?.rgb) return true;
  if (style?.bd && (style.bd.t || style.bd.b || style.bd.l || style.bd.r)) return true;
  return false;
}

/** 计算工作表的有效打印内容范围（覆盖有值/有背景/有边框的单元格与合并区域）。 */
export function computeSheetBounds(
  sheet: UniverSheetData,
  workbook: UniverWorkbookData,
): SheetBounds | undefined {
  let minRow = Number.POSITIVE_INFINITY;
  let maxRow = -1;
  let minCol = Number.POSITIVE_INFINITY;
  let maxCol = -1;

  for (const [rKey, rowMap] of Object.entries(sheet.cellData ?? {})) {
    const r = Number(rKey);
    if (!Number.isInteger(r) || r < 0 || !rowMap) continue;
    for (const [cKey, cell] of Object.entries(rowMap)) {
      const c = Number(cKey);
      if (!Number.isInteger(c) || c < 0) continue;
      const style = resolveStyle(workbook, cell?.s);
      if (!hasVisibleContent(cell, style)) continue;
      if (r < minRow) minRow = r;
      if (r > maxRow) maxRow = r;
      if (c < minCol) minCol = c;
      if (c > maxCol) maxCol = c;
    }
  }

  for (const m of sheet.mergeData ?? []) {
    if (m.startRow <= maxRow || m.startColumn <= maxCol || maxRow === -1) {
      // 仅纳入包含有效内容或位于有效范围附近的合并单元格
      const topLeft = sheet.cellData?.[m.startRow]?.[m.startColumn];
      const style = resolveStyle(workbook, topLeft?.s);
      if (hasVisibleContent(topLeft, style)) {
        if (m.startRow < minRow) minRow = m.startRow;
        if (m.endRow > maxRow) maxRow = m.endRow;
        if (m.startColumn < minCol) minCol = m.startColumn;
        if (m.endColumn > maxCol) maxCol = m.endColumn;
      }
    }
  }

  if (maxRow < 0 || maxCol < 0) return undefined;
  // 打印区域从第 0 行第 0 列起保留定位感，若前面整片空白则从最小行列起亦可；此处按实际最小范围更紧凑
  return { minRow, maxRow, minCol, maxCol };
}

function renderSheetSection(
  workbook: UniverWorkbookData,
  sheet: UniverSheetData,
  options: SheetPrintOptions,
  availWidthPx: number,
  availHeightPx: number,
  isLast: boolean,
): string {
  const bounds = computeSheetBounds(sheet, workbook);
  const titleHtml = options.showSheetTitle
    ? `<div class="sheet-title">${escapeHtml(sheet.name)}</div>`
    : '';
  const breakClass = isLast ? 'sheet-section sheet-last' : 'sheet-section';

  if (!bounds) {
    return `<section class="${breakClass}">${titleHtml}<div class="empty-sheet">（空白工作表）</div></section>`;
  }

  // 过滤隐藏行与隐藏列
  const visibleRows: number[] = [];
  for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
    if (sheet.rowData?.[r]?.hd === 1) continue;
    visibleRows.push(r);
  }
  const visibleCols: number[] = [];
  for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
    if (sheet.columnData?.[c]?.hd === 1) continue;
    visibleCols.push(c);
  }

  if (visibleRows.length === 0 || visibleCols.length === 0) {
    return `<section class="${breakClass}">${titleHtml}<div class="empty-sheet">（无可见单元格）</div></section>`;
  }

  const rowToVisIdx = new Map<number, number>();
  visibleRows.forEach((r, idx) => rowToVisIdx.set(r, idx));
  const colToVisIdx = new Map<number, number>();
  visibleCols.forEach((c, idx) => colToVisIdx.set(c, idx));

  // 计算可见网格坐标系下的合并单元格跨度，避免隐藏行列导致表格错位
  const skip = new Set<string>();
  const spanMap = new Map<string, { rs: number; cs: number }>();
  const visMerges: Array<{ r0: number; r1: number; c0: number; c1: number }> = [];

  for (const m of sheet.mergeData ?? []) {
    const vRows: number[] = [];
    for (let r = m.startRow; r <= m.endRow; r++) {
      const vi = rowToVisIdx.get(r);
      if (vi !== undefined) vRows.push(vi);
    }
    const vCols: number[] = [];
    for (let c = m.startColumn; c <= m.endColumn; c++) {
      const vi = colToVisIdx.get(c);
      if (vi !== undefined) vCols.push(vi);
    }
    if (vRows.length === 0 || vCols.length === 0) continue;
    const r0 = vRows[0]!;
    const r1 = vRows[vRows.length - 1]!;
    const c0 = vCols[0]!;
    const c1 = vCols[vCols.length - 1]!;
    visMerges.push({ r0, r1, c0, c1 });
    spanMap.set(`${r0}:${c0}`, { rs: vRows.length, cs: vCols.length });
    for (const vr of vRows) {
      for (const vc of vCols) {
        if (vr !== r0 || vc !== c0) skip.add(`${vr}:${vc}`);
      }
    }
  }

  const defaultColW = sheet.defaultColumnWidth ?? 88;
  const defaultRowH = sheet.defaultRowHeight ?? 24;
  const rowHeaderColW = options.showRowColHeaders ? 38 : 0;
  const colHeaderRowH = options.showRowColHeaders ? 22 : 0;

  const colWidths = visibleCols.map((c) => Math.max(24, Math.round(sheet.columnData?.[c]?.w ?? defaultColW)));
  const rowHeights = visibleRows.map((r) => Math.max(18, Math.round(sheet.rowData?.[r]?.h ?? defaultRowH)));

  const totalTableWidth = rowHeaderColW + colWidths.reduce((a, b) => a + b, 0);
  const titleReserveH = options.showSheetTitle ? 28 : 0;
  const totalTableHeight = titleReserveH + colHeaderRowH + rowHeights.reduce((a, b) => a + b, 0);

  let zoom = 1;
  if (options.scale === 'fit-width' && totalTableWidth > availWidthPx) {
    zoom = Math.max(0.2, availWidthPx / totalTableWidth);
  } else if (options.scale === 'fit-page') {
    const zw = availWidthPx / Math.max(1, totalTableWidth);
    const zh = availHeightPx / Math.max(1, totalTableHeight);
    zoom = Math.min(1, Math.max(0.2, Math.min(zw, zh)));
  }

  // 计算 <thead> 中重复标题行数，同时防止合并单元格横跨 <thead> 与 <tbody>
  let headDataRowCount = Math.min(Math.max(0, Math.floor(options.repeatHeaderRows)), visibleRows.length);
  if (headDataRowCount > 0) {
    let extended = true;
    while (extended) {
      extended = false;
      for (const vm of visMerges) {
        if (vm.r0 < headDataRowCount && vm.r1 >= headDataRowCount) {
          headDataRowCount = vm.r1 + 1;
          extended = true;
        }
      }
    }
    headDataRowCount = Math.min(headDataRowCount, visibleRows.length);
  }

  const showGrid = options.showGridlines && sheet.showGridlines !== 0;

  // S5 性能优化：缓存 styleKey -> 基础 CSS 片段，避免 10 万单元格重复拼接相同样式
  const styleCssCache = new Map<string, string>();
  const compileStaticStyleCss = (style: UniverStyleData | undefined): string => {
    if (!style) return 'vertical-align:middle;white-space:nowrap;';
    const css: string[] = [];
    if (style.ff) {
      const cleanFont = style.ff.replace(/"/g, '');
      css.push(`font-family:"${cleanFont}","Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;`);
    }
    if (style.fs) css.push(`font-size:${style.fs}pt;`);
    if (style.bl === 1) css.push('font-weight:700;');
    if (style.it === 1) css.push('font-style:italic;');

    const decorations: string[] = [];
    if (style.ul?.s === 1) decorations.push('underline');
    if (style.st?.s === 1) decorations.push('line-through');
    if (decorations.length > 0) css.push(`text-decoration:${decorations.join(' ')};`);

    const fg = normalizeColor(style.cl?.rgb);
    if (fg) css.push(`color:${fg};`);
    const bg = normalizeColor(style.bg?.rgb);
    if (bg) css.push(`background-color:${bg};`);

    const bt = borderSideToCss(style.bd?.t);
    const bb = borderSideToCss(style.bd?.b);
    const bl = borderSideToCss(style.bd?.l);
    const br = borderSideToCss(style.bd?.r);
    if (bt) css.push(`border-top:${bt};`);
    if (bb) css.push(`border-bottom:${bb};`);
    if (bl) css.push(`border-left:${bl};`);
    if (br) css.push(`border-right:${br};`);

    if (style.ht === 1) css.push('text-align:left;');
    else if (style.ht === 2) css.push('text-align:center;');
    else if (style.ht === 3) css.push('text-align:right;');

    if (style.vt === 1) css.push('vertical-align:top;');
    else if (style.vt === 3) css.push('vertical-align:bottom;');
    else css.push('vertical-align:middle;');

    if (style.tb === 3) {
      css.push('white-space:pre-wrap;word-break:break-word;');
    } else {
      css.push('white-space:nowrap;');
    }

    if (style.tr?.v === 1) {
      css.push('writing-mode:vertical-rl;text-orientation:upright;');
    }
    return css.join('');
  };

  const renderDataRow = (viRow: number): string => {
    const r = visibleRows[viRow]!;
    const rowH = rowHeights[viRow]!;
    const cellsHtml: string[] = [];

    if (options.showRowColHeaders) {
      cellsHtml.push(`<th class="hdr-row">${r + 1}</th>`);
    }

    for (let viCol = 0; viCol < visibleCols.length; viCol++) {
      const key = `${viRow}:${viCol}`;
      if (skip.has(key)) continue;
      const c = visibleCols[viCol]!;
      const cell = sheet.cellData?.[r]?.[c];
      const style = resolveStyle(workbook, cell?.s);
      const span = spanMap.get(key);
      const spanAttr = span
        ? `${span.rs > 1 ? ` rowspan="${span.rs}"` : ''}${span.cs > 1 ? ` colspan="${span.cs}"` : ''}`
        : '';

      let baseCss: string;
      if (typeof cell?.s === 'string') {
        const cached = styleCssCache.get(cell.s);
        if (cached !== undefined) {
          baseCss = cached;
        } else {
          baseCss = compileStaticStyleCss(style);
          styleCssCache.set(cell.s, baseCss);
        }
      } else {
        baseCss = compileStaticStyleCss(style);
      }

      // 无显式水平对齐时，按数据类型补充自动对齐（数字右对齐、布尔居中）
      let autoAlign = '';
      if (style?.ht === undefined) {
        if (typeof cell?.v === 'number' && cell.t !== 3) autoAlign = 'text-align:right;';
        else if (typeof cell?.v === 'boolean' || cell?.t === 3) autoAlign = 'text-align:center;';
      }

      const fullCss = autoAlign !== '' ? `${autoAlign}${baseCss}` : baseCss;
      const text = formatCellText(cell, style);
      const styleAttr = fullCss !== '' ? ` style="${fullCss}"` : '';
      cellsHtml.push(`<td${spanAttr}${styleAttr}>${escapeHtml(text)}</td>`);
    }

    return `<tr style="height:${rowH}px;">${cellsHtml.join('')}</tr>`;
  };

  const headRows: string[] = [];
  if (options.showRowColHeaders) {
    const colHdrs = visibleCols.map((c) => `<th class="hdr-col">${colIndexToLetters(c)}</th>`).join('');
    headRows.push(`<tr style="height:${colHeaderRowH}px;"><th class="hdr-corner"></th>${colHdrs}</tr>`);
  }
  for (let i = 0; i < headDataRowCount; i++) {
    headRows.push(renderDataRow(i));
  }

  const bodyRows: string[] = [];
  for (let i = headDataRowCount; i < visibleRows.length; i++) {
    bodyRows.push(renderDataRow(i));
  }

  const colsHtml = [
    ...(options.showRowColHeaders ? [`<col style="width:${rowHeaderColW}px;">`] : []),
    ...colWidths.map((w) => `<col style="width:${w}px;">`),
  ].join('');

  const tableClass = showGrid ? 'sheet-table with-grid' : 'sheet-table';
  const zoomStyle = zoom < 0.999 ? ` style="zoom:${zoom.toFixed(4)};"` : '';
  const theadHtml = headRows.length > 0 ? `<thead>${headRows.join('')}</thead>` : '';

  return `<section class="${breakClass}"${zoomStyle}>
  ${titleHtml}
  <table class="${tableClass}" style="width:${totalTableWidth}px;">
    <colgroup>${colsHtml}</colgroup>
    ${theadHtml}
    <tbody>${bodyRows.join('')}</tbody>
  </table>
</section>`;
}

/** 将 Univer 工作簿按指定打印参数生成完整自包含 HTML 文档。 */
export function buildSheetPrintHtml(
  workbook: UniverWorkbookData,
  rawOptions: Partial<SheetPrintOptions> = {},
  title = workbook.name || '电子表格',
): BuiltSheetPrintDocument {
  const options: SheetPrintOptions = {
    ...DEFAULT_SHEET_PRINT_OPTIONS,
    ...rawOptions,
  };
  const marginMm = Math.max(0, Math.min(35, options.marginMm ?? 10));
  const paper = PAPER_MM[options.paperSize] ?? PAPER_MM.A4;
  const landscape = options.orientation === 'landscape';
  const pageWidthMm = landscape ? paper.height : paper.width;
  const pageHeightMm = landscape ? paper.width : paper.height;
  // 留出 2px 容差防止浮点舍入触发多出 1px 横向溢页
  const availWidthPx = Math.max(100, (pageWidthMm - marginMm * 2) * PX_PER_MM - 2);
  const availHeightPx = Math.max(100, (pageHeightMm - marginMm * 2) * PX_PER_MM - 2);

  const orderedSheets = workbook.sheetOrder
    .map((id) => workbook.sheets[id])
    .filter((s): s is UniverSheetData => s !== undefined);

  let targetSheets: UniverSheetData[];
  if (options.scope === 'all-sheets') {
    const visibleOnes = orderedSheets.filter((s) => s.hidden !== 1);
    targetSheets = visibleOnes.length > 0 ? visibleOnes : orderedSheets;
  } else {
    const picked =
      (options.sheetId ? workbook.sheets[options.sheetId] : undefined) ??
      orderedSheets.find((s) => s.hidden !== 1) ??
      orderedSheets[0];
    targetSheets = picked ? [picked] : [];
  }

  const effectiveOptions: SheetPrintOptions = {
    ...options,
    marginMm,
    showSheetTitle: rawOptions.showSheetTitle ?? options.scope === 'all-sheets',
  };

  const sectionsHtml =
    targetSheets.length === 0
      ? '<section class="sheet-section sheet-last"><div class="empty-sheet">（工作簿为空）</div></section>'
      : targetSheets
          .map((sheet, idx) =>
            renderSheetSection(
              workbook,
              sheet,
              effectiveOptions,
              availWidthPx,
              availHeightPx,
              idx === targetSheets.length - 1,
            ),
          )
          .join('\n');

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page {
    size: ${options.paperSize} ${landscape ? 'landscape' : 'portrait'};
    margin: ${marginMm}mm;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #18181b;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif;
    font-size: 10pt;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet-section {
    page-break-after: always;
    break-after: page;
  }
  .sheet-section.sheet-last {
    page-break-after: auto;
    break-after: auto;
  }
  .sheet-title {
    margin: 0 0 8px 0;
    font-size: 12pt;
    font-weight: 700;
    color: #18181b;
  }
  .empty-sheet {
    padding: 24px 0;
    color: #71717a;
    font-size: 10pt;
  }
  table.sheet-table {
    border-collapse: collapse;
    table-layout: fixed;
    border-spacing: 0;
  }
  table.sheet-table thead {
    display: table-header-group;
  }
  table.sheet-table tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  table.sheet-table td,
  table.sheet-table th {
    padding: 2px 5px;
    overflow: hidden;
    text-overflow: clip;
    line-height: 1.35;
  }
  table.sheet-table.with-grid td {
    border: 1px solid #d4d4d8;
  }
  table.sheet-table th.hdr-col,
  table.sheet-table th.hdr-row,
  table.sheet-table th.hdr-corner {
    background-color: #f4f4f5;
    color: #52525b;
    font-weight: 600;
    font-size: 8.5pt;
    text-align: center;
    vertical-align: middle;
    border: 1px solid #a1a1aa;
  }
</style>
</head>
<body>
${sectionsHtml}
</body>
</html>`;

  return {
    html,
    sheetCount: targetSheets.length,
    paperSize: options.paperSize,
    landscape,
    marginMm,
  };
}
