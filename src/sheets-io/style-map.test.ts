import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { makeBorder, makeSide, rgbColor } from '@office-kit/xlsx/styles';
import {
  applyOoxmlTint,
  createBlankWorkbookData,
  DEFAULT_OFFICE_THEME_PALETTE,
  extractThemePalette,
  inspectCsvLossyContent,
  resolveXlsxColor,
  univerBorderToXlsx,
  univerTextRotationToXlsx,
  xlsxBorderToUniver,
  xlsxTextRotationToUniver,
} from './index.ts';

describe('S2 样式映射、主题色与 CSV 损耗检测', () => {
  it('从 xl/theme/theme1.xml 解析自定义主题色并按 OOXML tint 调制明暗', () => {
    const themeXml = `<?xml version="1.0" encoding="UTF-8"?>
      <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <a:themeElements>
          <a:clrScheme name="Custom">
            <a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1>
            <a:lt1><a:sysClr val="window" lastClr="FAFAFA"/></a:lt1>
            <a:accent1><a:srgbClr val="1F4E79"/></a:accent1>
            <a:accent2><a:srgbClr val="C00000"/></a:accent2>
          </a:clrScheme>
        </a:themeElements>
      </a:theme>`;
    const zipBytes = zipSync({ 'xl/theme/theme1.xml': new Uint8Array(Buffer.from(themeXml, 'utf8')) });
    const palette = extractThemePalette(zipBytes);
    expect(palette[0]).toBe('#FAFAFA');
    expect(palette[1]).toBe('#111111');
    expect(palette[4]).toBe('#1F4E79');
    expect(palette[5]).toBe('#C00000');

    // 正 tint 变亮，负 tint 变暗
    const base = resolveXlsxColor({ theme: 4 }, palette);
    const lighter = resolveXlsxColor({ theme: 4, tint: 0.6 }, palette);
    const darker = resolveXlsxColor({ theme: 4, tint: -0.4 }, palette);
    expect(base).toBe('#1F4E79');
    expect(lighter).not.toBe(base);
    expect(darker).not.toBe(base);
    expect(parseInt(lighter!.slice(1, 3), 16)).toBeGreaterThan(parseInt(base!.slice(1, 3), 16));
    expect(parseInt(darker!.slice(1, 3), 16)).toBeLessThan(parseInt(base!.slice(1, 3), 16));
    expect(applyOoxmlTint('#4472C4', 0)).toBe('#4472C4');
  });

  it('4 边边框与文本旋转角度双向映射无损', () => {
    const border = makeBorder({
      top: makeSide({ style: 'medium', color: rgbColor('1F4E79') }),
      bottom: makeSide({ style: 'double', color: rgbColor('C00000') }),
      left: makeSide({ style: 'thin', color: { theme: 4 } }),
      right: makeSide({ style: 'dashed', color: rgbColor('333333') }),
    });
    const uBd = xlsxBorderToUniver(border, DEFAULT_OFFICE_THEME_PALETTE);
    expect(uBd).toEqual({
      t: { s: 8, cl: { rgb: '#1F4E79' } },
      b: { s: 7, cl: { rgb: '#C00000' } },
      l: { s: 1, cl: { rgb: '#4472C4' } },
      r: { s: 4, cl: { rgb: '#333333' } },
    });

    const roundtrip = univerBorderToXlsx(uBd);
    expect(roundtrip?.top?.style).toBe('medium');
    expect(roundtrip?.bottom?.style).toBe('double');
    expect(roundtrip?.left?.style).toBe('thin');
    expect(roundtrip?.right?.style).toBe('dashed');

    expect(xlsxTextRotationToUniver(45)).toEqual({ a: 45, v: 0 });
    expect(univerTextRotationToXlsx({ a: 45, v: 0 })).toBe(45);
    expect(xlsxTextRotationToUniver(135)).toEqual({ a: -45, v: 0 });
    expect(univerTextRotationToXlsx({ a: -45, v: 0 })).toBe(135);
    expect(xlsxTextRotationToUniver(255)).toEqual({ a: 0, v: 1 });
    expect(univerTextRotationToXlsx({ a: 0, v: 1 })).toBe(255);
  });

  it('inspectCsvLossyContent 精准识别纯文本 CSV 与含多表/公式/合并/样式的损耗情形', () => {
    const plain = createBlankWorkbookData('csv-plain', 'plain.csv');
    plain.sheets.sheet_0!.cellData = { 0: { 0: { v: '项目', t: 1 }, 1: { v: 100, t: 2 } } };
    expect(inspectCsvLossyContent(plain)).toEqual({ lossy: false, reasons: [] });

    const rich = createBlankWorkbookData('csv-rich', 'rich.csv');
    rich.sheetOrder.push('sheet_1');
    rich.sheets.sheet_1 = { id: 'sheet_1', name: 'Sheet2', rowCount: 10, columnCount: 5, cellData: {} };
    rich.sheets.sheet_0!.mergeData = [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 }];
    rich.sheets.sheet_0!.cellData = { 0: { 0: { f: '=SUM(B1:B2)', v: 10, t: 2, s: 'st_1' } } };
    const loss = inspectCsvLossyContent(rich);
    expect(loss.lossy).toBe(true);
    expect(loss.reasons).toHaveLength(4);
  });
});
