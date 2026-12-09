// 水印与页码写入器（设计 §7.3 + M0 第 3 项结论）：
// 使用 @cantoo/pdf-lib + @cantoo/fontkit 在整份 PDF 里只嵌「一份共享的思源黑体子集」，
// 避免 PDFium 逐页压平带来的每页 ~90 KB 线性体积膨胀；直接写入页面内容流而非批注。
import fontkit from '@cantoo/fontkit';
import { PDFDocument, degrees, rgb } from '@cantoo/pdf-lib';
import sharp from 'sharp';
import { parsePageRange } from '../shared/page-range.ts';
import {
  computePageNumberOrigin,
  computeWatermarkCenters,
  formatPageNumber,
  parseHexColor,
  rotatedOriginForCenter,
  type PageNumberOptions,
  type WatermarkOptions,
} from '../shared/watermark-layout.ts';

function resolveTargetIndexes(totalPages: number, pageRange?: string): number[] {
  const spec = pageRange?.trim() ?? '';
  if (spec === '') {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const parsed = parsePageRange(spec, totalPages);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.pages.map((p) => p - 1);
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * 将文字水印或图片水印写入 PDF 页面内容流，返回修改后的完整 PDF 字节。
 * 文字水印使用内置思源黑体（Noto Sans SC）单一共享子集；图片水印支持 PNG/JPG/WebP/TIFF。
 */
export async function applyWatermarkToPdf(
  pdfBytes: Uint8Array,
  options: WatermarkOptions,
  notoFontBytes: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  const pages = doc.getPages();
  const targetIndexes = resolveTargetIndexes(pages.length, options.pageRange);
  const opacity = Math.max(0.05, Math.min(1, options.opacity));
  const angle = options.angle;

  if (options.kind === 'text') {
    const text = options.text.trim();
    if (text === '') throw new Error('水印文字不能为空');
    const fontSize = Math.max(8, Math.min(200, options.fontSize));
    const colorRgb = parseHexColor(options.color);

    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(notoFontBytes, { subset: true });
    const textWidth = font.widthOfTextAtSize(text, fontSize);
    const textHeight = font.heightAtSize(fontSize);

    for (const idx of targetIndexes) {
      const page = pages[idx];
      if (page === undefined) continue;
      const { width, height } = page.getSize();
      const centers = computeWatermarkCenters(
        width,
        height,
        options.tile,
        Math.max(textWidth * 1.45, 140),
        Math.max(textHeight * 3.2, 120),
      );
      for (const c of centers) {
        const origin = rotatedOriginForCenter(c.x, c.y, textWidth, textHeight, angle);
        page.drawText(text, {
          x: origin.x,
          y: origin.y,
          size: fontSize,
          font,
          color: rgb(colorRgb.r, colorRgb.g, colorRgb.b),
          opacity,
          rotate: degrees(angle),
        });
      }
    }
  } else {
    let rawImg = options.imageBytes;
    let embedded;
    if (isPng(rawImg)) {
      embedded = await doc.embedPng(rawImg);
    } else if (isJpeg(rawImg)) {
      embedded = await doc.embedJpg(rawImg);
    } else {
      // WebP / TIFF 等格式经 sharp 转为 PNG 再嵌入（只嵌入一份共享 XObject）
      rawImg = new Uint8Array(await sharp(rawImg).png().toBuffer());
      embedded = await doc.embedPng(rawImg);
    }

    const widthRatio = Math.max(0.05, Math.min(0.95, options.widthPercent / 100));
    const aspect = embedded.height > 0 && embedded.width > 0 ? embedded.height / embedded.width : 1;

    for (const idx of targetIndexes) {
      const page = pages[idx];
      if (page === undefined) continue;
      const { width, height } = page.getSize();
      const drawW = width * widthRatio;
      const drawH = drawW * aspect;
      const centers = computeWatermarkCenters(
        width,
        height,
        options.tile,
        Math.max(drawW * 1.5, 120),
        Math.max(drawH * 1.5, 120),
      );
      for (const c of centers) {
        const origin = rotatedOriginForCenter(c.x, c.y, drawW, drawH, angle);
        page.drawImage(embedded, {
          x: origin.x,
          y: origin.y,
          width: drawW,
          height: drawH,
          opacity,
          rotate: degrees(angle),
        });
      }
    }
  }

  return doc.save();
}

/**
 * 为指定页码范围写入页码（单一共享思源黑体子集），返回修改后的完整 PDF 字节。
 */
export async function applyPageNumbersToPdf(
  pdfBytes: Uint8Array,
  options: PageNumberOptions,
  notoFontBytes: Uint8Array,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  const pages = doc.getPages();
  const targetIndexes = resolveTargetIndexes(pages.length, options.pageRange);
  const fontSize = Math.max(6, Math.min(48, options.fontSize));
  const colorRgb = parseHexColor(options.color);
  const marginPt = options.marginPt ?? 28;
  const startNumber = Number.isInteger(options.startNumber) ? options.startNumber : 1;
  const totalLabel = startNumber + targetIndexes.length - 1;

  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(notoFontBytes, { subset: true });

  for (let seq = 0; seq < targetIndexes.length; seq++) {
    const idx = targetIndexes[seq]!;
    const page = pages[idx];
    if (page === undefined) continue;
    const label = formatPageNumber(options.template, startNumber + seq, totalLabel);
    const textWidth = font.widthOfTextAtSize(label, fontSize);
    const { width, height } = page.getSize();
    const origin = computePageNumberOrigin(width, height, options.position, textWidth, fontSize, marginPt);
    page.drawText(label, {
      x: origin.x,
      y: origin.y,
      size: fontSize,
      font,
      color: rgb(colorRgb.r, colorRgb.g, colorRgb.b),
    });
  }

  return doc.save();
}
