// Glyphless 无字形隐形文字层单测：坐标换算、字体体积、PDFium 实际文字提取与页面外观零改动验证。
import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { localEngine } from '@embedpdf/engine';
import { describe, expect, it } from 'vitest';
import {
  buildGlyphlessTrueTypeFont,
  computeOcrPlacement,
  embedInvisibleOcrLayer,
} from './ocr-text-layer.ts';

describe('Glyphless 无字形隐形文字层', () => {
  // 钉住像素坐标框正确翻转 Y 轴为 PDF 点坐标，并算出精准覆盖框宽的水平缩放 Tz
  it('OCR 像素坐标框准确换算为 PDF 底部原点坐标与水平缩放', () => {
    const p = computeOcrPlacement({ x: 300, y: 150, width: 600, height: 100 }, 3000, 4000, 600, 800, 6);
    expect(p).not.toBeNull();
    expect(p!.x).toBeCloseTo(60, 4);
    expect(p!.y).toBeCloseTo(800 - 50, 4); // (150+100)/4000 * 800 = 50 -> 750
    expect(p!.width).toBeCloseTo(120, 4);
    expect(p!.height).toBeCloseTo(20, 4);
    expect(p!.tzPercent).toBeCloseTo(100, 4); // 6 chars * 20pt = 120pt -> 100%
  });

  // 钉住内置 GlyphLessFont 仅约数百字节且嵌入 5 页中英文隐形层后总增量 < 20 KB、PDFium 完整可读且视觉像素 0 变化
  it('写入 5 页中英文无字形隐形层体积增量极小、PDFium 可提取全文且画面零改动', async () => {
    const ttf = buildGlyphlessTrueTypeFont();
    expect(ttf.byteLength).toBeLessThan(1024);

    // 建一份 5 页纯色矩形 PDF（模拟无文字扫描页）
    const baseDoc = await PDFDocument.create();
    for (let i = 0; i < 5; i++) {
      const page = baseDoc.addPage([595, 842]);
      page.drawRectangle({ x: 40, y: 40, width: 515, height: 762, color: rgb(0.95, 0.96, 0.98) });
    }
    const baseBytes = await baseDoc.save({ useObjectStreams: true });

    const layers = Array.from({ length: 5 }, (_, idx) => ({
      pageIndex: idx,
      imageWidth: 2480,
      imageHeight: 3508,
      items: [
        { text: `第${idx + 1}页 开卷办公离线识别测试 2026`, box: { x: 200, y: 300, width: 1200, height: 80 } },
        { text: 'Invoice #A-9901 金额人民币壹万元整', box: { x: 200, y: 500, width: 1400, height: 70 } },
      ],
    }));

    const outBytes = await embedInvisibleOcrLayer(baseBytes, layers);
    const deltaKb = (outBytes.byteLength - baseBytes.byteLength) / 1024;
    // 5 页全部中英文隐形层总增量应远小于 20 KB（绝不能嵌 8 MB 思源黑体！）
    expect(deltaKb).toBeLessThan(20);

    const engine = localEngine({ runtime: { prefer: 'wasm' } });
    try {
      const beforeDoc = await engine.open({ kind: 'bytes', bytes: baseBytes }, { scope: ['*'] });
      const beforeP0 = (await beforeDoc.pages.list()).pages[0]!;
      const beforeImg = await beforeDoc
        .page(beforeP0.ref)
        .render.image({ viewport: { kind: 'scale', scale: 0.5 }, format: 'png' });
      await beforeDoc.close();

      const afterDoc = await engine.open({ kind: 'bytes', bytes: outBytes }, { scope: ['*'] });
      const afterPages = (await afterDoc.pages.list()).pages;
      const t1 = await afterDoc.page(afterPages[0]!.ref).text.get();
      const t5 = await afterDoc.page(afterPages[4]!.ref).text.get();
      expect(t1.text).toContain('开卷办公离线识别测试');
      expect(t1.text).toContain('壹万元整');
      expect(t5.text).toContain('第5页');

      // 外观完全不变：3 Tr + 空轮廓无字形渲染出的 PNG 与原页逐字节相同
      const afterImg = await afterDoc
        .page(afterPages[0]!.ref)
        .render.image({ viewport: { kind: 'scale', scale: 0.5 }, format: 'png' });
      expect(beforeImg.source.kind).toBe('bytes');
      expect(afterImg.source.kind).toBe('bytes');
      if (beforeImg.source.kind === 'bytes' && afterImg.source.kind === 'bytes') {
        expect(Buffer.compare(Buffer.from(beforeImg.source.bytes), Buffer.from(afterImg.source.bytes))).toBe(0);
      }
      await afterDoc.close();
    } finally {
      await engine.destroy();
    }
  }, 20_000);
});
