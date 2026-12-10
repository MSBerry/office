/**
 * S0 #8 打印与导出 PDF 排版原型：
 * 将 @office-kit/xlsx 工作表转为精确 CSS HTML，交由 Electron webContents.printToPDF() 输出矢量 PDF。
 */
import { loadWorkbook } from '@office-kit/xlsx/io';
import { fromBuffer } from '@office-kit/xlsx/node';
import { getSheetByIndex } from '@office-kit/xlsx/workbook';
import { getCell, getCellExtent, getMergedCells } from '@office-kit/xlsx/worksheet';
import { isFormulaValue, isRichTextValue, isErrorValue, richTextToString } from '@office-kit/xlsx/cell';
import { builtinFormatCode } from '@office-kit/xlsx/styles';

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function argbToCss(argb?: string): string | undefined {
  if (!argb) return undefined;
  const clean = argb.replace(/^#/, '');
  if (clean.length === 8) return `#${clean.slice(2)}`;
  if (clean.length === 6) return `#${clean}`;
  return undefined;
}

function formatNumberSimple(val: number, fmt?: string): string {
  if (!fmt || fmt === 'General') return String(val);
  if (fmt.includes('%')) return `${(val * 100).toFixed(2)}%`;
  if (fmt.includes('¥')) {
    return `¥${val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (fmt.includes('#,##0.00')) {
    return val.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return String(val);
}

export async function renderFirstSheetToPrintHtml(buf: Buffer | Uint8Array): Promise<string> {
  const wb = await loadWorkbook(fromBuffer(Buffer.from(buf)));
  const ws = getSheetByIndex(wb, 0);
  if (!ws) throw new Error('工作簿为空');

  const ext = getCellExtent(ws);
  if (!ext) return '<!doctype html><html><body>空表</body></html>';

  const merges = getMergedCells(ws);
  const skip = new Set<string>();
  const spanMap = new Map<string, { rs: number; cs: number }>();
  for (const m of merges) {
    spanMap.set(`${m.minRow}:${m.minCol}`, { rs: m.maxRow - m.minRow + 1, cs: m.maxCol - m.minCol + 1 });
    for (let r = m.minRow; r <= m.maxRow; r++) {
      for (let c = m.minCol; c <= m.maxCol; c++) {
        if (r !== m.minRow || c !== m.minCol) skip.add(`${r}:${c}`);
      }
    }
  }

  const colWidths: number[] = [];
  for (let c = ext.minCol; c <= ext.maxCol; c++) {
    const dim = ws.columnDimensions.get(c);
    colWidths.push(dim?.width ? Math.round(dim.width * 7.8 + 12) : 84);
  }

  const rowsHtml: string[] = [];
  for (let r = ext.minRow; r <= ext.maxRow; r++) {
    const rowDim = ws.rowDimensions.get(r);
    const hCss = rowDim?.height ? `height:${Math.round(rowDim.height * 1.333)}px;` : '';
    const cellsHtml: string[] = [];
    for (let c = ext.minCol; c <= ext.maxCol; c++) {
      const key = `${r}:${c}`;
      if (skip.has(key)) continue;
      const cell = getCell(ws, r, c);
      const span = spanMap.get(key);
      const spanAttr = span
        ? `${span.rs > 1 ? ` rowspan="${span.rs}"` : ''}${span.cs > 1 ? ` colspan="${span.cs}"` : ''}`
        : '';

      const xf = cell ? wb.styles.cellXfs[cell.styleId] : undefined;
      const font = xf?.fontId !== undefined ? wb.styles.fonts[xf.fontId] : undefined;
      const fill = xf?.fillId !== undefined ? wb.styles.fills[xf.fillId] : undefined;
      const rawNumFmt = xf?.numFmtId !== undefined ? wb.styles.numFmts.get(xf.numFmtId) : undefined;
      const numFmt =
        (typeof rawNumFmt === 'string' ? rawNumFmt : rawNumFmt?.formatCode) ??
        (xf?.numFmtId !== undefined ? builtinFormatCode(xf.numFmtId) : undefined);

      const styles: string[] = ['border:1px solid #888;', 'padding:4px 6px;'];
      if (font?.name) styles.push(`font-family:"${font.name}","Microsoft YaHei",sans-serif;`);
      if (font?.size) styles.push(`font-size:${font.size}pt;`);
      if (font?.bold) styles.push('font-weight:700;');
      if (font?.italic) styles.push('font-style:italic;');
      if (font?.strike) styles.push('text-decoration:line-through;');
      const fg = font?.color?.kind === 'rgb' ? argbToCss(font.color.rgb) : undefined;
      if (fg) styles.push(`color:${fg};`);
      if (fill?.kind === 'pattern' && fill.pattern === 'solid' && fill.fgColor?.kind === 'rgb') {
        const bg = argbToCss(fill.fgColor.rgb);
        if (bg) styles.push(`background:${bg};`);
      }
      if (xf?.alignment?.horizontal) styles.push(`text-align:${xf.alignment.horizontal};`);
      if (xf?.alignment?.vertical) {
        const vMap: Record<string, string> = { top: 'top', center: 'middle', bottom: 'bottom' };
        styles.push(`vertical-align:${vMap[xf.alignment.vertical] ?? 'middle'};`);
      }
      if (xf?.alignment?.wrapText) styles.push('white-space:normal;word-break:break-word;');

      let text = '';
      const val = cell?.value ?? null;
      if (val !== null) {
        if (isFormulaValue(val)) {
          if (typeof val.cachedValue === 'number') text = formatNumberSimple(val.cachedValue, numFmt);
          else if (val.cachedValue !== undefined) text = String(val.cachedValue);
          else text = `=${val.formula}`;
        } else if (isRichTextValue(val)) {
          text = richTextToString(val.runs);
        } else if (isErrorValue(val)) {
          text = val.code;
        } else if (val instanceof Date) {
          text = val.toISOString().slice(0, 10);
        } else if (typeof val === 'number') {
          text = formatNumberSimple(val, numFmt);
        } else if (typeof val === 'boolean') {
          text = val ? 'TRUE' : 'FALSE';
        } else if (typeof val === 'string') {
          text = val;
        }
      }
      cellsHtml.push(`<td${spanAttr} style="${styles.join('')}">${escHtml(text)}</td>`);
    }
    rowsHtml.push(`<tr style="${hCss}">${cellsHtml.join('')}</tr>`);
  }

  const colGroup = colWidths.map((w) => `<col style="width:${w}px">`).join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { margin: 0; font-family: "Microsoft YaHei", "SimSun", sans-serif; font-size: 10pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  table { border-collapse: collapse; table-layout: fixed; width: 100%; }
  td { box-sizing: border-box; overflow: hidden; }
</style>
</head>
<body>
  <table><colgroup>${colGroup}</colgroup><tbody>${rowsHtml.join('')}</tbody></table>
</body>
</html>`;
}
