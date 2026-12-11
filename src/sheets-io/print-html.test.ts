import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlankWorkbookData, type UniverWorkbookData } from '../shared/sheets.ts';
import {
  buildSheetPrintHtml,
  colIndexToLetters,
  computeSheetBounds,
  formatCellText,
  formatNumericValue,
} from './print-html.ts';
import { xlsxBytesToUniver } from './xlsx-io.ts';

describe('print-html helpers', () => {
  it('converts 0-based column indices to Excel letters', () => {
    expect(colIndexToLetters(0)).toBe('A');
    expect(colIndexToLetters(25)).toBe('Z');
    expect(colIndexToLetters(26)).toBe('AA');
    expect(colIndexToLetters(27)).toBe('AB');
    expect(colIndexToLetters(701)).toBe('ZZ');
  });

  it('formats numbers, currency, percentages, and Excel date serials', () => {
    expect(formatNumericValue(0.1 + 0.2, 'General')).toBe('0.3');
    expect(formatNumericValue(12580.5, '¥#,##0.00')).toBe('¥12,580.50');
    expect(formatNumericValue(-88.2, '¥#,##0.00')).toBe('-¥88.20');
    expect(formatNumericValue(0.1865, '0.00%')).toBe('18.65%');
    expect(formatNumericValue(0.5, '0%')).toBe('50%');
    expect(formatNumericValue(1234567, '#,##0')).toBe('1,234,567');
    // 2026-01-01 = Excel serial 46023
    expect(formatNumericValue(46023, 'yyyy-mm-dd')).toBe('2026-01-01');
    expect(formatNumericValue(46023, 'yyyy/mm/dd')).toBe('2026/01/01');
    expect(formatNumericValue(46023, 'yyyy年mm月dd日')).toBe('2026年01月01日');
  });

  it('prefers rich text dataStream and handles booleans and cached formula values', () => {
    expect(
      formatCellText({
        v: 'fallback',
        p: { id: 'd1', body: { dataStream: '超链接文本\r\n' } },
      }),
    ).toBe('超链接文本');
    expect(formatCellText({ v: 1, t: 3 })).toBe('TRUE');
    expect(formatCellText({ v: 0, t: 3 })).toBe('FALSE');
    expect(formatCellText({ v: 99.5, f: '=SUM(A1:A2)' }, { n: { pattern: '¥#,##0.00' } })).toBe('¥99.50');
  });
});

describe('buildSheetPrintHtml', () => {
  function buildSampleWorkbook(): UniverWorkbookData {
    const wb = createBlankWorkbookData('wb-print', '财务报表.xlsx');
    wb.styles = {
      title: {
        bl: 1,
        fs: 14,
        ht: 2,
        vt: 2,
        cl: { rgb: '#FFFFFF' },
        bg: { rgb: '#1F4E78' },
        bd: {
          t: { s: 8, cl: { rgb: '#000000' } },
          b: { s: 7, cl: { rgb: '#333333' } },
        },
      },
      money: {
        n: { pattern: '¥#,##0.00' },
        tb: 3,
      },
      vert: {
        tr: { a: 0, v: 1 },
        ul: { s: 1 },
        st: { s: 1 },
        it: 1,
      },
    };
    const s1 = wb.sheets.sheet_0!;
    s1.name = '季度汇总';
    s1.cellData = {
      0: {
        0: { v: '2026年季度财务汇总', t: 1, s: 'title' },
      },
      1: {
        0: { v: '项目', t: 1 },
        1: { v: '隐藏列内容', t: 1 },
        2: { v: '金额', t: 1 },
      },
      2: {
        0: { v: '华东区', t: 1, s: 'vert' },
        1: { v: 'skip', t: 1 },
        2: { v: 12580.5, t: 2, s: 'money' },
      },
      3: {
        0: { v: '隐藏行内容', t: 1 },
      },
    };
    s1.mergeData = [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 2 }];
    s1.columnData = {
      0: { w: 120 },
      1: { w: 100, hd: 1 },
      2: { w: 140 },
    };
    s1.rowData = {
      0: { h: 32 },
      3: { h: 24, hd: 1 },
    };

    wb.sheetOrder.push('sheet_1', 'sheet_hidden');
    wb.sheets.sheet_1 = {
      id: 'sheet_1',
      name: '明细表',
      rowCount: 20,
      columnCount: 5,
      cellData: { 0: { 0: { v: '明细第一行', t: 1 } } },
    };
    wb.sheets.sheet_hidden = {
      id: 'sheet_hidden',
      name: '隐藏工作表',
      hidden: 1,
      rowCount: 10,
      columnCount: 5,
      cellData: { 0: { 0: { v: '不应打印', t: 1 } } },
    };
    return wb;
  }

  it('skips hidden rows/columns and adjusts merged colspan cleanly', () => {
    const wb = buildSampleWorkbook();
    const res = buildSheetPrintHtml(wb, {
      scope: 'active-sheet',
      sheetId: 'sheet_0',
      paperSize: 'A4',
      orientation: 'landscape',
      scale: 'actual',
      showGridlines: true,
      showRowColHeaders: false,
      repeatHeaderRows: 0,
      marginMm: 12,
    });

    expect(res.sheetCount).toBe(1);
    expect(res.landscape).toBe(true);
    expect(res.html).toContain('@page {');
    expect(res.html).toContain('size: A4 landscape;');
    expect(res.html).toContain('margin: 12mm;');
    expect(res.html).toContain('colspan="2"'); // 3 cols minus 1 hidden col = 2
    expect(res.html).toContain('2026年季度财务汇总');
    expect(res.html).toContain('¥12,580.50');
    expect(res.html).not.toContain('隐藏列内容');
    expect(res.html).not.toContain('隐藏行内容');
    expect(res.html).toContain('background-color:#1F4E78;');
    expect(res.html).toContain('border-top:2px solid #000000;');
    expect(res.html).toContain('border-bottom:3px double #333333;');
    expect(res.html).toContain('writing-mode:vertical-rl;');
    expect(res.html).toContain('text-decoration:underline line-through;');
    expect(res.html).toContain('with-grid');
  });

  it('places row/col headers and repeating title rows in <thead> and protects crossing merges', () => {
    const wb = createBlankWorkbookData('wb-hdr', '表头.xlsx');
    const s = wb.sheets.sheet_0!;
    s.cellData = {
      0: { 0: { v: '跨两行主表头', t: 1 }, 1: { v: '指标', t: 1 } },
      1: { 1: { v: '子指标', t: 1 } },
      2: { 0: { v: '数据行1', t: 1 }, 1: { v: 100, t: 2 } },
    };
    // Merge A1:A2 crosses row 0 -> row 1; requesting repeatHeaderRows=1 must expand thead to 2 rows
    s.mergeData = [{ startRow: 0, endRow: 1, startColumn: 0, endColumn: 0 }];

    const res = buildSheetPrintHtml(wb, {
      scope: 'active-sheet',
      showRowColHeaders: true,
      repeatHeaderRows: 1,
      showGridlines: false,
    });

    expect(res.html).not.toContain('class="sheet-table with-grid"');
    expect(res.html).toContain('class="sheet-table"');
    expect(res.html).toContain('<th class="hdr-col">A</th>');
    expect(res.html).toContain('<th class="hdr-col">B</th>');
    expect(res.html).toContain('<th class="hdr-row">1</th>');
    // Both row 0 and row 1 should be inside <thead>, while row 2 is in <tbody>
    const theadPart = res.html.split('<thead>')[1]?.split('</thead>')[0] ?? '';
    const tbodyPart = res.html.split('<tbody>')[1]?.split('</tbody>')[0] ?? '';
    expect(theadPart).toContain('跨两行主表头');
    expect(theadPart).toContain('子指标');
    expect(tbodyPart).toContain('数据行1');
    expect(tbodyPart).not.toContain('子指标');
  });

  it('computes fit-width zoom for wide sheets and skips hidden sheets in all-sheets scope', () => {
    const wb = buildSampleWorkbook();
    // Make sheet_1 very wide (20 cols * 120px = 2400px > A4 portrait ~718px)
    const s1 = wb.sheets.sheet_1!;
    for (let c = 0; c < 20; c++) {
      s1.cellData[0]![c] = { v: `列${c + 1}`, t: 1 };
      s1.columnData = s1.columnData ?? {};
      s1.columnData[c] = { w: 120 };
    }

    const res = buildSheetPrintHtml(wb, {
      scope: 'all-sheets',
      paperSize: 'A4',
      orientation: 'portrait',
      scale: 'fit-width',
    });

    expect(res.sheetCount).toBe(2); // skips sheet_hidden
    expect(res.html).toContain('size: A4 portrait;');
    expect(res.html).toContain('季度汇总');
    expect(res.html).toContain('明细表');
    expect(res.html).not.toContain('不应打印');
    expect(res.html).toContain('style="zoom:0.');
  });

  it('handles empty sheets safely without crashing', () => {
    const wb = createBlankWorkbookData('wb-empty', '空表.xlsx');
    expect(computeSheetBounds(wb.sheets.sheet_0!, wb)).toBeUndefined();
    const res = buildSheetPrintHtml(wb);
    expect(res.sheetCount).toBe(1);
    expect(res.html).toContain('（空白工作表）');
  });

  it('renders real styles-matrix.xlsx sample with Chinese text and formatted numbers', async () => {
    const samplesDir = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
    const samplePath = join(samplesDir, 'sheets', 'generated', 'styles-matrix.xlsx');
    if (!existsSync(samplePath)) return;

    const bytes = new Uint8Array(readFileSync(samplePath));
    const wb = await xlsxBytesToUniver(bytes, 'sample-s4', 'styles-matrix.xlsx');
    const res = buildSheetPrintHtml(wb, {
      scope: 'active-sheet',
      paperSize: 'A4',
      orientation: 'landscape',
      scale: 'fit-width',
      repeatHeaderRows: 1,
    });

    expect(res.sheetCount).toBe(1);
    expect(res.html).toContain('¥12,580.50');
    expect(res.html).toContain('18.65%');
  });
});
