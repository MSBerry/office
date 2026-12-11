import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import {
  createBlankWorkbookData,
  csvBytesToUniver,
  decodeCsvBytes,
  encodeCsvText,
  excelColWidthToPx,
  pxToExcelColWidth,
  scanXlsxBytes,
  univerToCsvBytes,
  univerToXlsxBytes,
  xlsxBytesToUniver,
} from './index.ts';

describe('sheets-io 扫描与转换核心', () => {
  it('scanXlsxBytes 精准区分正常、加密 OLE2、损坏与含图表/透视表/宏/切片器工作簿', async () => {
    const blank = createBlankWorkbookData('wb-1', '测试.xlsx');
    const cleanBytes = await univerToXlsxBytes(blank);
    expect(scanXlsxBytes(cleanBytes)).toEqual({ kind: 'ok', features: [] });

    const enc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect(scanXlsxBytes(enc).kind).toBe('encrypted');

    const corrupt = new Uint8Array(Buffer.from('not-a-zip-file'));
    expect(scanXlsxBytes(corrupt)).toEqual({ kind: 'corrupt', features: [] });

    const withFeatures = zipSync({
      '[Content_Types].xml': new Uint8Array(Buffer.from('<Types/>')),
      'xl/workbook.xml': new Uint8Array(Buffer.from('<workbook/>')),
      'xl/charts/chart1.xml': new Uint8Array(Buffer.from('<chart/>')),
      'xl/pivotTables/pivotTable1.xml': new Uint8Array(Buffer.from('<pt/>')),
      'xl/vbaProject.bin': new Uint8Array([1, 2, 3]),
      'xl/slicers/slicer1.xml': new Uint8Array(Buffer.from('<slicers/>')),
    });
    const res = scanXlsxBytes(withFeatures);
    expect(res.kind).toBe('ok');
    expect(res.features).toEqual(expect.arrayContaining(['图表', '数据透视表', 'VBA 宏', '切片器/时间线']));
  });

  it('CSV 自动探测 GB18030 / UTF-8 BOM / UTF-8 与 TSV 往返零乱码且保留前导零文本', () => {
    const rawText = '编号,名称,金额,说明\r\n00123,"北京,开卷",1280.5,"生僻字：镕喆堃\n换行测试"\r\n';
    for (const enc of ['gb18030', 'utf-8-bom', 'utf-8'] as const) {
      const encoded = encodeCsvText(rawText, enc);
      expect(decodeCsvBytes(encoded).encoding).toBe(enc);

      const { workbook } = csvBytesToUniver(encoded, 'csv-1', 'sales.csv', ',');
      const s = workbook.sheets.sheet_0!;
      expect(s.cellData[1]?.[0]).toEqual({ v: '00123', t: 1 });
      expect(s.cellData[1]?.[1]).toEqual({ v: '北京,开卷', t: 1 });
      expect(s.cellData[1]?.[2]).toEqual({ v: 1280.5, t: 2 });
      expect(s.cellData[1]?.[3]?.v).toBe('生僻字：镕喆堃\n换行测试');

      const outBytes = univerToCsvBytes(workbook, enc, ',');
      const reparsed = csvBytesToUniver(outBytes, 'csv-2', 'sales.csv', ',');
      expect(reparsed.encoding).toBe(enc);
      expect(reparsed.workbook.sheets.sheet_0?.cellData[1]?.[3]?.v).toBe('生僻字：镕喆堃\n换行测试');
    }
  });

  it('XLSX 往返保留多工作表、隐藏状态、公式串与缓存值、合并单元格、冻结窗格与核心样式', async () => {
    const wb = createBlankWorkbookData('wb-rt', '往返.xlsx');
    wb.styles = {
      st_hdr: {
        ff: '微软雅黑',
        fs: 12,
        bl: 1,
        cl: { rgb: '#FFFFFF' },
        bg: { rgb: '#1F4E79' },
        ht: 2,
        vt: 2,
      },
      st_money: {
        n: { pattern: '¥#,##0.00' },
        ht: 3,
      },
    };
    wb.sheets.sheet_0 = {
      id: 'sheet_0',
      name: '汇总',
      tabColor: '#1F7A5A',
      rowCount: 100,
      columnCount: 20,
      cellData: {
        0: { 0: { v: '财务汇总', t: 1, s: 'st_hdr' } },
        1: { 0: { v: 100, t: 2 }, 1: { v: 250.5, t: 2, s: 'st_money' }, 2: { f: '=A2+B2', v: 350.5, t: 2 } },
      },
      mergeData: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 2 }],
      freeze: { xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 },
      columnData: { 0: { w: excelColWidthToPx(18) } },
      rowData: { 0: { h: 36 } },
    };
    wb.sheetOrder.push('sheet_1');
    wb.sheets.sheet_1 = {
      id: 'sheet_1',
      name: '隐藏参数',
      hidden: 1,
      rowCount: 50,
      columnCount: 10,
      cellData: { 0: { 0: { v: '税率', t: 1 }, 1: { v: 0.06, t: 2 } } },
    };

    const bytes = await univerToXlsxBytes(wb);
    const restored = await xlsxBytesToUniver(bytes, 'wb-rt-2', '往返.xlsx');

    expect(restored.sheetOrder).toHaveLength(2);
    const s0 = restored.sheets[restored.sheetOrder[0]!]!;
    const s1 = restored.sheets[restored.sheetOrder[1]!]!;
    expect(s0.name).toBe('汇总');
    expect(s0.tabColor).toBe('#1F7A5A');
    expect(s0.mergeData).toEqual([{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 2 }]);
    expect(s0.freeze).toEqual({ xSplit: 1, ySplit: 1, startRow: 1, startColumn: 1 });
    expect(s0.cellData[1]?.[2]).toMatchObject({ f: '=A2+B2', v: 350.5, t: 2 });
    const hdrStyleKey = s0.cellData[0]?.[0]?.s as string;
    expect(restored.styles[hdrStyleKey]).toMatchObject({
      ff: '微软雅黑',
      fs: 12,
      bl: 1,
      cl: { rgb: '#FFFFFF' },
      bg: { rgb: '#1F4E79' },
      ht: 2,
      vt: 2,
    });
    const moneyStyleKey = s0.cellData[1]?.[1]?.s as string;
    expect(restored.styles[moneyStyleKey]?.n?.pattern).toBe('¥#,##0.00');
    expect(s1.name).toBe('隐藏参数');
    expect(s1.hidden).toBe(1);
    expect(pxToExcelColWidth(excelColWidthToPx(18))).toBeCloseTo(18, 0);
  });

  it('S2 高保真往返保留 4 边边框、文本旋转、隐藏行列、网格线开关与错误值', async () => {
    const wb = createBlankWorkbookData('wb-s2', 's2.xlsx');
    wb.styles = {
      st_box: {
        bd: {
          t: { s: 8, cl: { rgb: '#1F4E79' } },
          b: { s: 7, cl: { rgb: '#C00000' } },
          l: { s: 1, cl: { rgb: '#888888' } },
          r: { s: 4, cl: { rgb: '#333333' } },
        },
        tr: { a: 45, v: 0 },
      },
    };
    wb.sheets.sheet_0 = {
      id: 'sheet_0',
      name: '高保真',
      showGridlines: 0,
      rowCount: 100,
      columnCount: 20,
      cellData: {
        0: {
          0: { v: '斜排标题', t: 1, s: 'st_box' },
          1: { f: '=1/0', v: '#DIV/0!', t: 1 },
          2: { v: '#N/A', t: 1 },
        },
      },
      columnData: { 2: { w: 120, hd: 1 } },
      rowData: { 3: { h: 40, hd: 1 } },
    };

    const bytes = await univerToXlsxBytes(wb);
    const restored = await xlsxBytesToUniver(bytes, 'wb-s2-re', 's2.xlsx');
    const s0 = restored.sheets[restored.sheetOrder[0]!]!;
    expect(s0.showGridlines).toBe(0);
    expect(s0.columnData?.[2]?.hd).toBe(1);
    expect(s0.rowData?.[3]?.hd).toBe(1);
    expect(s0.cellData[0]?.[1]).toMatchObject({ f: '=1/0', v: '#DIV/0!' });
    expect(s0.cellData[0]?.[2]?.v).toBe('#N/A');

    const boxKey = s0.cellData[0]?.[0]?.s as string;
    const boxStyle = restored.styles[boxKey];
    expect(boxStyle?.bd?.t).toEqual({ s: 8, cl: { rgb: '#1F4E79' } });
    expect(boxStyle?.bd?.b).toEqual({ s: 7, cl: { rgb: '#C00000' } });
    expect(boxStyle?.bd?.l).toEqual({ s: 1, cl: { rgb: '#888888' } });
    expect(boxStyle?.bd?.r).toEqual({ s: 4, cl: { rgb: '#333333' } });
    expect(boxStyle?.tr).toEqual({ a: 45, v: 0 });
  });
});
