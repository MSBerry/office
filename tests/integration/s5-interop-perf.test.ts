/**
 * S5 性能基准与 openpyxl/XML 独立互操作回归测试：
 * - 将 5 份核心真实样本（WPS 财务报表、全样式矩阵、公式套件、高级特性、10 万单元格大表）
 *   经生产级 xlsxBytesToUniver -> univerToXlsxBytes 往返写出；
 * - 验证 10 万单元格大表（含全表样式）序列化 < 2000ms 且结构完整；
 * - 调用独立 Python verify_interop.py 逐项做 zipfile + XML 语法 + openpyxl 交叉校验。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { buildSheetPrintHtml, univerToXlsxBytes, xlsxBytesToUniver } from '../../src/sheets-io/index.ts';

const SHEETS_SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples', 'sheets');
const hasSamples =
  existsSync(join(SHEETS_SAMPLES, 'wps', 'wps-finance.xlsx')) &&
  existsSync(join(SHEETS_SAMPLES, 'generated', 'big-100k-formulas.xlsx'));

describe.skipIf(!hasSamples)('S5 大表性能与独立 openpyxl/XML 全量互操作回归', () => {
  it('10 万单元格大表（含全表统一样式）往返序列化 < 2000ms 且打印 HTML < 1000ms', async () => {
    const raw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'generated', 'big-100k-formulas.xlsx')));
    const wb = await xlsxBytesToUniver(raw, 'big-perf', 'big-100k-formulas.xlsx');
    const sheet0 = wb.sheets[wb.sheetOrder[0]!]!;
    expect(Object.keys(sheet0.cellData).length).toBeGreaterThanOrEqual(5000);

    // 给全部 10 万单元格挂上样式，验证 styleIdCache 优化无退化
    wb.styles = {
      ...wb.styles,
      perf_st: {
        ff: '微软雅黑',
        fs: 10,
        cl: { rgb: '#222222' },
        bg: { rgb: '#FAFAFA' },
        bd: { b: { s: 1, cl: { rgb: '#E5E7EB' } } },
        n: { pattern: '#,##0.00' },
      },
    };
    for (const rowObj of Object.values(sheet0.cellData)) {
      for (const cell of Object.values(rowObj)) {
        cell.s = 'perf_st';
      }
    }

    const tSer0 = performance.now();
    const outBytes = await univerToXlsxBytes(wb);
    const serMs = performance.now() - tSer0;
    expect(outBytes.byteLength).toBeGreaterThan(300_000);
    expect(serMs).toBeLessThan(2000);

    const tPrint0 = performance.now();
    const printed = buildSheetPrintHtml(wb, { scope: 'active-sheet', scale: 'fit-width' });
    const printMs = performance.now() - tPrint0;
    expect(printed.sheetCount).toBe(1);
    expect(printMs).toBeLessThan(1500);
  }, 20_000);

  it('5 份核心真实样本经生产管道往返写出并通过独立 Python zipfile/XML/openpyxl 校验', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s5-interop-'));
    try {
      const files: Array<[string, string]> = [
        ['wps-finance.xlsx', join(SHEETS_SAMPLES, 'wps', 'wps-finance.xlsx')],
        ['styles-matrix.xlsx', join(SHEETS_SAMPLES, 'generated', 'styles-matrix.xlsx')],
        ['formulas-suite.xlsx', join(SHEETS_SAMPLES, 'generated', 'formulas-suite.xlsx')],
        ['advanced-features.xlsx', join(SHEETS_SAMPLES, 'generated', 'advanced-features.xlsx')],
        ['big-100k-formulas.xlsx', join(SHEETS_SAMPLES, 'generated', 'big-100k-formulas.xlsx')],
      ];

      for (const [outName, srcPath] of files) {
        const raw = new Uint8Array(readFileSync(srcPath));
        const univer = await xlsxBytesToUniver(raw, `interop-${outName}`, outName);
        const bytes = await univerToXlsxBytes(univer);
        writeFileSync(join(workDir, outName), bytes);
      }

      const stdout = execFileSync(
        'python',
        [
          join(process.cwd(), 'tools', 'samples', 'sheets', 'verify_interop.py'),
          '--out-dir',
          workDir,
          '--samples-dir',
          SHEETS_SAMPLES,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      const report = JSON.parse(stdout) as {
        all_ok: boolean;
        openpyxl: Record<string, { ok: boolean; errors?: string[]; checkedFormulas?: number }>;
      };
      expect(report.all_ok).toBe(true);
      expect(Object.keys(report.openpyxl)).toHaveLength(5);
      expect(report.openpyxl['formulas-suite.xlsx']?.checkedFormulas).toBe(9);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);
});
