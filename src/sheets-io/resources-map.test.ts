import { describe, expect, it } from 'vitest';
import {
  buildHyperlinkDoc,
  createBlankWorkbookData,
  extractHyperlinkFromCell,
  formatA1Range,
  parseA1Range,
  RES_CONDITIONAL_FORMATTING,
  RES_DATA_VALIDATION,
  RES_FILTER,
  RES_NOTE,
  univerToXlsxBytes,
  xlsxBytesToUniver,
} from './index.ts';

describe('S3 高级 OOXML 资源双向映射', () => {
  it('A1 区域解析与格式化、超链接单元格文档双向提取', () => {
    const r = parseA1Range('B2:E26');
    expect(r).toEqual({ startRow: 1, endRow: 25, startColumn: 1, endColumn: 4 });
    expect(formatA1Range(r!)).toBe('B2:E26');
    expect(formatA1Range(parseA1Range('AA10')!)).toBe('AA10');

    const doc = buildHyperlinkDoc('开卷官网', 'https://github.com/MSBerry/office', '项目主页', 'hl_test');
    const extracted = extractHyperlinkFromCell({ v: '开卷官网', t: 1, p: doc });
    expect(extracted).toEqual({
      url: 'https://github.com/MSBerry/office',
      tooltip: '项目主页',
      display: '开卷官网',
    });
  });

  it('筛选、数据验证、条件格式、批注与超链接完整 .xlsx 往返无损', async () => {
    const wb = createBlankWorkbookData('wb-s3', 's3.xlsx');
    wb.sheets.sheet_0!.cellData = {
      0: { 0: { v: '员工', t: 1 }, 1: { v: '部门', t: 1 }, 2: { v: '得分', t: 1 }, 3: { v: '链接', t: 1 } },
      1: {
        0: { v: '张三', t: 1 },
        1: { v: '研发部', t: 1 },
        2: { v: 92, t: 2 },
        3: {
          v: 'GitHub',
          t: 1,
          p: buildHyperlinkDoc('GitHub', 'https://github.com/MSBerry/office', '代码库', 'hl_1'),
        },
      },
      2: {
        0: { v: '李四', t: 1 },
        1: { v: '产品部', t: 1 },
        2: { v: 68, t: 2 },
        3: {
          v: '跳转到 A1',
          t: 1,
          p: buildHyperlinkDoc('跳转到 A1', '#Sheet1!A1', undefined, 'hl_2'),
        },
      },
    };
    wb.resources = [
      {
        name: RES_FILTER,
        data: JSON.stringify({
          sheet_0: { ref: { startRow: 0, endRow: 2, startColumn: 0, endColumn: 3 } },
        }),
      },
      {
        name: RES_DATA_VALIDATION,
        data: JSON.stringify({
          sheet_0: [
            {
              uid: 'dv_1',
              type: 'list',
              formula1: '研发部,产品部,运营部',
              allowBlank: true,
              ranges: [{ startRow: 1, endRow: 10, startColumn: 1, endColumn: 1 }],
            },
            {
              uid: 'dv_2',
              type: 'whole',
              operator: 'between',
              formula1: '0',
              formula2: '100',
              ranges: [{ startRow: 1, endRow: 10, startColumn: 2, endColumn: 2 }],
            },
          ],
        }),
      },
      {
        name: RES_CONDITIONAL_FORMATTING,
        data: JSON.stringify({
          sheet_0: [
            {
              cfId: 'cf_1',
              stopIfTrue: false,
              ranges: [{ startRow: 1, endRow: 10, startColumn: 2, endColumn: 2 }],
              rule: {
                type: 'highlightCell',
                subType: 'number',
                operator: 'greaterThanOrEqual',
                value: 85,
                style: { bg: { rgb: '#C6EFCE' }, cl: { rgb: '#006100' }, bl: 1 },
              },
            },
            {
              cfId: 'cf_2',
              stopIfTrue: false,
              ranges: [{ startRow: 1, endRow: 10, startColumn: 2, endColumn: 2 }],
              rule: {
                type: 'colorScale',
                config: [
                  { index: 0, color: '#F8696B', value: { type: 'min' } },
                  { index: 1, color: '#63BE7B', value: { type: 'max' } },
                ],
              },
            },
            {
              cfId: 'cf_3',
              stopIfTrue: false,
              ranges: [{ startRow: 1, endRow: 10, startColumn: 2, endColumn: 2 }],
              rule: {
                type: 'dataBar',
                isShowValue: true,
                config: {
                  min: { type: 'min' },
                  max: { type: 'max' },
                  isGradient: true,
                  positiveColor: '#5B9BD5',
                  nativeColor: '#FF5252',
                },
              },
            },
          ],
        }),
      },
      {
        name: RES_NOTE,
        data: JSON.stringify({
          sheet_0: {
            1: { 0: { id: 'n1', row: 1, col: 0, width: 180, height: 84, note: '重点跟进员工', show: false } },
          },
        }),
      },
    ];

    const bytes = await univerToXlsxBytes(wb);
    const restored = await xlsxBytesToUniver(bytes, 'wb-s3-re', 's3.xlsx');

    const getRes = (name: string) => {
      const entry = restored.resources?.find((r) => r.name === name);
      return entry ? JSON.parse(entry.data) : undefined;
    };

    expect(getRes(RES_FILTER)?.sheet_0?.ref).toEqual({ startRow: 0, endRow: 2, startColumn: 0, endColumn: 3 });
    expect(getRes(RES_DATA_VALIDATION)?.sheet_0).toHaveLength(2);
    expect(getRes(RES_DATA_VALIDATION)?.sheet_0?.[0]?.formula1).toBe('研发部,产品部,运营部');
    expect(getRes(RES_DATA_VALIDATION)?.sheet_0?.[1]).toMatchObject({
      type: 'whole',
      operator: 'between',
      formula1: '0',
      formula2: '100',
    });

    const cfs = getRes(RES_CONDITIONAL_FORMATTING)?.sheet_0 as Array<{ rule: { type: string } }>;
    expect(cfs).toHaveLength(3);
    expect(cfs.map((c) => c.rule.type)).toEqual(['highlightCell', 'colorScale', 'dataBar']);

    const notes = getRes(RES_NOTE)?.sheet_0;
    expect(notes?.['1']?.['0']?.note).toBe('重点跟进员工');

    const d2Link = extractHyperlinkFromCell(restored.sheets.sheet_0!.cellData[1]![3]!);
    expect(d2Link?.url).toBe('https://github.com/MSBerry/office');
    const d3Link = extractHyperlinkFromCell(restored.sheets.sheet_0!.cellData[2]![3]!);
    expect(d3Link?.url).toBe('#Sheet1!A1');
  });
});
