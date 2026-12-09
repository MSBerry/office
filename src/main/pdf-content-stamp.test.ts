// 水印与页码写入器单测（不依赖外部样本，现场创建空白多页 PDF 验证共享字体子集增量与页码范围）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { applyPageNumbersToPdf, applyWatermarkToPdf } from './pdf-content-stamp.ts';

const NOTO_PATH = join(process.cwd(), 'node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');

async function makeBlankPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return doc.save();
}

describe('水印与页码共享子集写入', () => {
  // 钉住 20 页文档同时写入中文平铺水印与中文页码只嵌一份共享子集，总增量远小于 300 KB
  it('多页写入中文平铺水印和页码时只嵌入单一共享字体子集', async () => {
    const noto = new Uint8Array(readFileSync(NOTO_PATH));
    const blank20 = await makeBlankPdf(20);

    const withWm = await applyWatermarkToPdf(
      blank20,
      {
        kind: 'text',
        text: '开卷办公 内部资料',
        fontSize: 36,
        color: '#cc0000',
        opacity: 0.25,
        angle: 35,
        tile: true,
      },
      noto,
    );
    const withBoth = await applyPageNumbersToPdf(
      withWm,
      {
        template: '第 {n} 页 共 {total} 页',
        position: 'bottom-center',
        startNumber: 1,
        fontSize: 10,
        color: '#444444',
      },
      noto,
    );

    const deltaKb = (withBoth.byteLength - blank20.byteLength) / 1024;
    expect(deltaKb).toBeGreaterThan(5);
    expect(deltaKb).toBeLessThan(300);

    const reloaded = await PDFDocument.load(withBoth);
    expect(reloaded.getPageCount()).toBe(20);
  }, 15_000);

  // 钉住图片水印与指定页码范围可正确写入且不破坏页数
  it('图片水印支持按页码范围写入并保持页数不变', async () => {
    const noto = new Uint8Array(readFileSync(NOTO_PATH));
    const blank5 = await makeBlankPdf(5);
    // 1x1 红色 PNG
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const out = await applyWatermarkToPdf(
      blank5,
      {
        kind: 'image',
        imageBytes: new Uint8Array(tinyPng),
        widthPercent: 25,
        opacity: 0.3,
        angle: 0,
        tile: false,
        pageRange: '1-2, 5',
      },
      noto,
    );
    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(5);
  });
});
