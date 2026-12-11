import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  csvBytesToUniver,
  extractHyperlinkFromCell,
  RES_CONDITIONAL_FORMATTING,
  RES_DATA_VALIDATION,
  RES_FILTER,
  RES_NOTE,
  scanXlsxBytes,
  univerToCsvBytes,
  univerToXlsxBytes,
  xlsxBytesToUniver,
} from '../../src/sheets-io/index.ts';

const SHEETS_SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples', 'sheets');
const hasSamples = existsSync(join(SHEETS_SAMPLES, 'wps', 'wps-finance.xlsx'));

describe.skipIf(!hasSamples)('S1 真实 WPS 与 openpyxl 表格样本集成测试', () => {
  it('WPS 中文财务报表往返保留多工作表、公式与货币格式', async () => {
    const raw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'wps', 'wps-finance.xlsx')));
    expect(scanXlsxBytes(raw)).toEqual({ kind: 'ok', features: [] });

    const univer = await xlsxBytesToUniver(raw, 'wps-fin', 'wps-finance.xlsx');
    expect(univer.sheetOrder).toHaveLength(2);
    const names = univer.sheetOrder.map((id) => univer.sheets[id]!.name);
    expect(names).toEqual(expect.arrayContaining(['财务明细', '部门汇总']));

    const roundtrip = await univerToXlsxBytes(univer);
    const reopened = await xlsxBytesToUniver(roundtrip, 'wps-fin-2', 'wps-finance.xlsx');
    expect(reopened.sheetOrder).toHaveLength(2);
    const sumSheet = Object.values(reopened.sheets).find((s) => s.name === '部门汇总')!;
    expect(sumSheet.cellData[1]?.[1]?.f).toContain('SUMIFS');
  });

  it('精准识别真 WPS 图表表、真 WPS 加密表与损坏文件', () => {
    const chartRaw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'wps', 'wps-chart.xlsx')));
    const chartScan = scanXlsxBytes(chartRaw);
    expect(chartScan.kind).toBe('ok');
    expect(chartScan.features).toContain('图表');

    const encRaw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'wps', 'wps-encrypted.xlsx')));
    expect(scanXlsxBytes(encRaw).kind).toBe('encrypted');

    const corruptRaw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'edge', 'corrupt.xlsx')));
    expect(scanXlsxBytes(corruptRaw).kind).toBe('corrupt');
  });

  it('GB18030 中文 CSV 自动识别并往返保留生僻字与跨行字段', () => {
    const raw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'csv', 'gbk-sales.csv')));
    const { workbook, encoding } = csvBytesToUniver(raw, 'csv-gbk', 'gbk-sales.csv', ',');
    expect(encoding).toBe('gb18030');
    const sheet = workbook.sheets.sheet_0!;
    const allText = JSON.stringify(sheet.cellData);
    expect(allText).toContain('镕、喆、堃');
    expect(allText).not.toContain('\ufffd');

    const out = univerToCsvBytes(workbook, encoding, ',');
    const re = csvBytesToUniver(out, 'csv-gbk-2', 'gbk-sales.csv', ',');
    expect(re.encoding).toBe('gb18030');
    expect(JSON.stringify(re.workbook.sheets.sheet_0?.cellData)).toContain('镕、喆、堃');
  });

  it('S2 styles-matrix.xlsx 真实样本高保真往返保留 4 边边框、双底边、颜色与冻结窗格', async () => {
    const raw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'generated', 'styles-matrix.xlsx')));
    const univer = await xlsxBytesToUniver(raw, 'sm-1', 'styles-matrix.xlsx');
    const s0 = univer.sheets[univer.sheetOrder[0]!]!;
    // 第 2 行表头有 medium 上下边框与 thin 左右边框
    const hdrStyle = univer.styles[s0.cellData[1]?.[0]?.s as string];
    expect(hdrStyle?.bd?.t?.s).toBe(8); // medium
    expect(hdrStyle?.bd?.l?.s).toBe(1); // thin
    // D7 合计有双底边
    const totalStyle = univer.styles[s0.cellData[6]?.[3]?.s as string];
    expect(totalStyle?.bd?.b?.s).toBe(7); // double

    const bytes = await univerToXlsxBytes(univer);
    const re = await xlsxBytesToUniver(bytes, 'sm-2', 'styles-matrix.xlsx');
    const reS0 = re.sheets[re.sheetOrder[0]!]!;
    expect(reS0.freeze).toEqual({ xSplit: 1, ySplit: 2, startRow: 2, startColumn: 1 });
    const reTotalStyle = re.styles[reS0.cellData[6]?.[3]?.s as string];
    expect(reTotalStyle?.bd?.b?.s).toBe(7);
  });

  it('S3 advanced-features.xlsx 真实样本完整往返保留筛选、数据验证、3 种条件格式、批注与超链接', async () => {
    const raw = new Uint8Array(readFileSync(join(SHEETS_SAMPLES, 'generated', 'advanced-features.xlsx')));
    const univer = await xlsxBytesToUniver(raw, 'adv-1', 'advanced-features.xlsx');
    const bytes = await univerToXlsxBytes(univer);
    const re = await xlsxBytesToUniver(bytes, 'adv-2', 'advanced-features.xlsx');

    const parseRes = (name: string) => {
      const hit = re.resources?.find((r) => r.name === name);
      return hit ? JSON.parse(hit.data) : undefined;
    };

    expect(parseRes(RES_FILTER)?.sheet_0?.ref).toEqual({
      startRow: 0,
      endRow: 25,
      startColumn: 0,
      endColumn: 4,
    });
    expect(parseRes(RES_DATA_VALIDATION)?.sheet_0).toHaveLength(2);
    expect(parseRes(RES_DATA_VALIDATION)?.sheet_0?.[0]?.formula1).toContain('研发部');
    expect(parseRes(RES_CONDITIONAL_FORMATTING)?.sheet_0).toHaveLength(3);
    expect(parseRes(RES_NOTE)?.sheet_0?.['1']?.['0']?.note).toBe('重点关注员工表现');
    expect(extractHyperlinkFromCell(re.sheets.sheet_0!.cellData[1]![3]!)?.url).toBe(
      'https://github.com/MSBerry/office',
    );
  });
});
