// 图片转 PDF 核心（设计 §7.4）：
// - 支持 JPG / PNG / WebP / TIFF（明确拒绝 HEIC 并给出清晰提示）；
// - 页面尺寸可选 A4 / Letter / 与图片同大，可设边距；
// - A4 / Letter 按每张图片宽高比自动判断横版或竖版。
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import sharp from 'sharp';

export type ImagePdfPageSize = 'a4' | 'letter' | 'image';

export interface ImagesToPdfOptions {
  pageSize: ImagePdfPageSize;
  marginMm: number;
}

export interface ImagePageLayout {
  pageWidth: number;
  pageHeight: number;
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

const MM_TO_PT = 72 / 25.4;
const A4_SHORT = 595.28;
const A4_LONG = 841.89;
const LETTER_SHORT = 612;
const LETTER_LONG = 792;

export function isHeicPath(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return ext === '.heic' || ext === '.heif';
}

/** 按页面尺寸、边距与每张图片宽高比计算最终页面大小与居中绘制框（横图自动用横版页）。 */
export function computeImagePageLayout(
  imgWidth: number,
  imgHeight: number,
  pageSize: ImagePdfPageSize,
  marginMm: number,
): ImagePageLayout {
  const w = Math.max(1, imgWidth);
  const h = Math.max(1, imgHeight);
  const marginPt = Math.max(0, marginMm) * MM_TO_PT;

  if (pageSize === 'image') {
    // 按 96 DPI 换算到 PDF points（避免 4000px 照片变成超长巨页）
    const scale = 72 / 96;
    const drawWidth = w * scale;
    const drawHeight = h * scale;
    return {
      pageWidth: drawWidth + marginPt * 2,
      pageHeight: drawHeight + marginPt * 2,
      drawX: marginPt,
      drawY: marginPt,
      drawWidth,
      drawHeight,
    };
  }

  const [shortSide, longSide] = pageSize === 'letter' ? [LETTER_SHORT, LETTER_LONG] : [A4_SHORT, A4_LONG];
  const isLandscape = w > h;
  const pageWidth = isLandscape ? longSide : shortSide;
  const pageHeight = isLandscape ? shortSide : longSide;

  const usableW = Math.max(20, pageWidth - marginPt * 2);
  const usableH = Math.max(20, pageHeight - marginPt * 2);
  const fitScale = Math.min(usableW / w, usableH / h);
  const drawWidth = w * fitScale;
  const drawHeight = h * fitScale;

  return {
    pageWidth,
    pageHeight,
    drawX: (pageWidth - drawWidth) / 2,
    drawY: (pageHeight - drawHeight) / 2,
    drawWidth,
    drawHeight,
  };
}

export async function imagesToPdfBytes(
  imagePaths: readonly string[],
  options: ImagesToPdfOptions,
  hooks: { isCancelled?: () => boolean; onProgress?: (index: number, total: number) => void } = {},
): Promise<Uint8Array> {
  if (imagePaths.length === 0) throw new Error('请至少选择一张图片');

  for (const p of imagePaths) {
    if (isHeicPath(p)) {
      throw new Error(`暂不支持 HEIC / HEIF 格式（${p}），请先转换为 JPG 或 PNG。`);
    }
  }

  const doc = await PDFDocument.create();

  for (let i = 0; i < imagePaths.length; i++) {
    if (hooks.isCancelled?.()) throw new Error('CANCELLED');
    hooks.onProgress?.(i, imagePaths.length);

    const filePath = imagePaths[i]!;
    // 先读成 Buffer 再交给 sharp，避免 libvips 在 Windows 上缓存文件句柄导致原图被锁定
    const imgBuf = await readFile(filePath);
    const oriented = sharp(imgBuf).rotate();
    const meta = await oriented.metadata();
    const hasAlpha = Boolean(meta.hasAlpha);

    let embedded;
    let imgW: number;
    let imgH: number;

    if (hasAlpha) {
      const { data, info } = await oriented.png().toBuffer({ resolveWithObject: true });
      embedded = await doc.embedPng(data);
      imgW = info.width;
      imgH = info.height;
    } else {
      const { data, info } = await oriented.jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      embedded = await doc.embedJpg(data);
      imgW = info.width;
      imgH = info.height;
    }

    const layout = computeImagePageLayout(imgW, imgH, options.pageSize, options.marginMm);
    const page = doc.addPage([layout.pageWidth, layout.pageHeight]);
    page.drawImage(embedded, {
      x: layout.drawX,
      y: layout.drawY,
      width: layout.drawWidth,
      height: layout.drawHeight,
    });
  }

  return doc.save();
}
