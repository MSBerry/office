// PDF 压缩「压完变大或省太少就不输出」判据与纯空白/大图压缩单测。
import { PDFDocument } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { COMPRESS_PRESETS, compressPdfBytes, isWorthWritingCompressed } from './pdf-compress.ts';

describe('PDF 压缩核心', () => {
  // 钉住压完反而变大或省不到 2% / 1 KB 时直接拒绝输出新文件（设计 §7.4、§9）
  it('压完变大或几乎未缩小判定为不值得输出', () => {
    expect(isWorthWritingCompressed(100_000, 105_000)).toBe(false);
    expect(isWorthWritingCompressed(100_000, 100_000)).toBe(false);
    expect(isWorthWritingCompressed(100_000, 99_000)).toBe(false); // 仅省 1%
    expect(isWorthWritingCompressed(10_000, 9_500)).toBe(false); // 不足 1 KB
    expect(isWorthWritingCompressed(100_000, 95_000)).toBe(true); // 省 5% 且 > 1 KB
  });

  // 钉住无图小 PDF 压缩后被识别为无需输出，含高分辨率图 PDF 压缩后体积显著下降
  it('无图文档不输出新文件，含大图文档在强力档下显著缩小', async () => {
    const emptyDoc = await PDFDocument.create();
    emptyDoc.addPage([595, 842]);
    const emptyBytes = await emptyDoc.save();
    const emptyRes = await compressPdfBytes(emptyBytes, COMPRESS_PRESETS.medium);
    expect(emptyRes.worthWriting).toBe(false);

    // 构造一张带噪声渐变的高分辨率 1800x1200 PNG 塞进 PDF（Flate 图像）
    const w = 1600;
    const h = 1000;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 3;
        raw[idx] = (x * 7 + y * 3) & 255;
        raw[idx + 1] = (x * 5 + y * 11) & 255;
        raw[idx + 2] = (x * 13 + y * 17) & 255;
      }
    }
    const bigJpg = await sharp(raw, { raw: { width: w, height: h, channels: 3 } })
      .jpeg({ quality: 98 })
      .toBuffer();

    const imgDoc = await PDFDocument.create();
    const embedded = await imgDoc.embedJpg(bigJpg);
    const page = imgDoc.addPage([595, 842]);
    page.drawImage(embedded, { x: 20, y: 200, width: 555, height: 347 });
    const imgPdf = await imgDoc.save();

    const res = await compressPdfBytes(imgPdf, COMPRESS_PRESETS.strong);
    expect(res.stats.recoded).toBe(1);
    expect(res.worthWriting).toBe(true);
    expect(res.afterBytes).toBeLessThan(res.beforeBytes * 0.6);
  }, 15_000);
});
