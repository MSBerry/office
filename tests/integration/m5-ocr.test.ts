// M5 真实扫描件离线 OCR 集成测试：
// 用合成扫描图生成纯图像无文字 PDF → 300 DPI 渲染 → 离线 PP-OCRv6 small 识别 →
// 写入 Glyphless 无字形隐形文字层 → PDFium 重开验证：
// 1. 识别文字与真值字错误率 CER < 0.05；
// 2. 单页隐形文字层体积增量 < 15 KB（实测记录进 M5 报告，回应设计 §7.5「每页实际多出多少体积未测」）；
// 3. 页面渲染像素 0 变化（隐形文字层不影响原扫描外观）。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { imagesToPdfBytes } from '../../src/main/images-to-pdf.ts';

function charErrorRate(truth: string, actual: string): number {
  const a = [...truth.replace(/\s+/g, '')];
  const b = [...actual.replace(/\s+/g, '')];
  if (a.length === 0) return b.length === 0 ? 0 : 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1);
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return (prev[b.length] ?? 0) / a.length;
}
import { OfflineOcrRunner, pageHasEmbeddedText, resolveOcrModelFiles } from '../../src/main/ocr-engine.ts';
import { embedInvisibleOcrLayer } from '../../src/main/ocr-text-layer.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const SCAN_JPG = join(SAMPLES, 'scans', 'scan-01.jpg');
const SCAN_TXT = join(SAMPLES, 'scans', 'scan-01.txt');

const MISSING = [SCAN_JPG, SCAN_TXT].filter((p) => !existsSync(p));
if (MISSING.length > 0) {
  console.warn(`[m5-ocr.test] 跳过扫描件离线 OCR 集成测试，缺少样本:\n  - ${MISSING.join('\n  - ')}`);
}

let hasLocalModels = false;
try {
  resolveOcrModelFiles();
  hasLocalModels = true;
} catch {
  console.warn('[m5-ocr.test] 跳过离线 OCR 集成测试：未找到 vendor/ocr 模型（请先运行 npm run ocr:fetch）');
}

const describeWithOcr = MISSING.length === 0 && hasLocalModels ? describe : describe.skip;

describeWithOcr('M5 真实扫描件离线 OCR 与无字形隐形文字层', () => {
  // 钉住扫描件经离线 PP-OCRv6 small 写无字形隐形层后可高准确率搜索提取、增量极小且画面零改动
  it('纯图扫描件离线识别并写无字形隐形层后 CER < 0.05、单页增量 < 15 KB 且画面像素零变化', async () => {
    const truth = readFileSync(SCAN_TXT, 'utf8');
    const scanPdf = await imagesToPdfBytes([SCAN_JPG], { pageSize: 'a4', marginMm: 0 });

    const engine = localEngine({ runtime: { prefer: 'wasm' } });
    const ocr = new OfflineOcrRunner();
    try {
      const srcDoc = await engine.open({ kind: 'bytes', bytes: scanPdf }, { scope: ['*'] });
      const p0 = (await srcDoc.pages.list()).pages[0]!;
      const beforeText = await srcDoc.page(p0.ref).text.get();
      expect(pageHasEmbeddedText(beforeText.text)).toBe(false);

      const beforePreview = await srcDoc
        .page(p0.ref)
        .render.image({ viewport: { kind: 'scale', scale: 0.5 }, format: 'png' });

      const rendered300 = await srcDoc
        .page(p0.ref)
        .render.image({ viewport: { kind: 'scale', scale: 300 / 72 }, format: 'png' });
      await srcDoc.close();
      expect(rendered300.source.kind).toBe('bytes');
      if (rendered300.source.kind !== 'bytes') return;

      const pngBytes = rendered300.source.bytes;
      const meta = await sharp(pngBytes).metadata();
      await ocr.init();
      const items = await ocr.recognizePng(pngBytes);
      expect(items.length).toBeGreaterThan(3);

      const outPdf = await embedInvisibleOcrLayer(scanPdf, [
        {
          pageIndex: 0,
          imageWidth: meta.width!,
          imageHeight: meta.height!,
          items,
        },
      ]);

      const deltaKb = (outPdf.byteLength - scanPdf.byteLength) / 1024;
      console.log(`[m5-ocr.test] 真实扫描页无字形隐形文字层体积增量: +${deltaKb.toFixed(2)} KB`);
      expect(deltaKb).toBeLessThan(15);

      const afterDoc = await engine.open({ kind: 'bytes', bytes: outPdf }, { scope: ['*'] });
      const ap0 = (await afterDoc.pages.list()).pages[0]!;
      const afterText = await afterDoc.page(ap0.ref).text.get();
      expect(pageHasEmbeddedText(afterText.text)).toBe(true);

      const score = charErrorRate(truth, afterText.text);
      console.log(`[m5-ocr.test] 扫描页隐形文字层 PDFium 提取 CER: ${score.toFixed(4)}`);
      expect(score).toBeLessThan(0.05);

      const afterPreview = await afterDoc
        .page(ap0.ref)
        .render.image({ viewport: { kind: 'scale', scale: 0.5 }, format: 'png' });
      await afterDoc.close();

      if (beforePreview.source.kind === 'bytes' && afterPreview.source.kind === 'bytes') {
        expect(Buffer.compare(Buffer.from(beforePreview.source.bytes), Buffer.from(afterPreview.source.bytes))).toBe(0);
      }
    } finally {
      await ocr.destroy();
      await engine.destroy();
    }
  }, 60_000);
});
