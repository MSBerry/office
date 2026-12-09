// 图片转 PDF 页面排版（横竖自动判定、边距、HEIC 拦截）与多格式图片合成单测。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { computeImagePageLayout, imagesToPdfBytes, isHeicPath } from './images-to-pdf.ts';

describe('图片转 PDF', () => {
  // 钉住 A4/Letter 按每张图宽高比自动选横版或竖版，且保留边距不越界
  it('按图片宽高比自动判断横竖版并计算居中绘制框', () => {
    const landscape = computeImagePageLayout(1600, 900, 'a4', 10);
    expect(landscape.pageWidth).toBeGreaterThan(landscape.pageHeight);
    expect(landscape.drawX).toBeGreaterThan(20);

    const portrait = computeImagePageLayout(900, 1600, 'a4', 10);
    expect(portrait.pageHeight).toBeGreaterThan(portrait.pageWidth);

    expect(isHeicPath('C:\\photo.HEIC')).toBe(true);
    expect(isHeicPath('C:\\photo.webp')).toBe(false);
  });

  // 钉住 JPG + PNG + WebP 混合转 PDF 生成对应横竖页且拒绝 HEIC
  it('支持 PNG、JPG、WebP 混合生成多页 PDF 并自动区分横竖版', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kaijuan-img2pdf-'));
    try {
      const p1 = join(dir, 'wide.jpg');
      const p2 = join(dir, 'tall.png');
      const p3 = join(dir, 'square.webp');
      await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 200, g: 100, b: 80 } } })
        .jpeg()
        .toFile(p1);
      await sharp({ create: { width: 200, height: 400, channels: 4, background: { r: 50, g: 120, b: 220, alpha: 0.8 } } })
        .png()
        .toFile(p2);
      await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 60, g: 180, b: 90 } } })
        .webp()
        .toFile(p3);

      const pdfBytes = await imagesToPdfBytes([p1, p2, p3], { pageSize: 'a4', marginMm: 10 });
      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBe(3);
      expect(doc.getPage(0).getWidth()).toBeGreaterThan(doc.getPage(0).getHeight());
      expect(doc.getPage(1).getHeight()).toBeGreaterThan(doc.getPage(1).getWidth());

      await expect(imagesToPdfBytes([join(dir, 'a.heic')], { pageSize: 'a4', marginMm: 10 })).rejects.toThrow('HEIC');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
