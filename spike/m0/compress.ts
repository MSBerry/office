// 图片重新编码：只动 JPEG 编码的 RGB / 灰度图，按目标 DPI 缩小、按质量重编码，变大就保留原图。
// M4 压缩功能以这份为起点，届时要把「按整页估算 DPI」换成按内容流里的放置矩阵逐图算。
import sharp from 'sharp';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';

export interface CompressLevel { maxDpi: number; quality: number }

const DCT = PDFName.of('DCTDecode');
const N = (s: string) => PDFName.of(s);

function isDct(filter: unknown): boolean {
  return filter === DCT || (filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === DCT);
}

/** 颜色分量数；认不出的色彩空间（Indexed、Separation、Lab……）返回 null，一律不碰。 */
function components(cs: unknown): number | null {
  if (cs === N('DeviceRGB')) return 3;
  if (cs === N('DeviceGray')) return 1;
  if (cs === N('DeviceCMYK')) return 4;
  if (cs instanceof PDFArray && cs.lookup(0) === N('ICCBased')) {
    const icc = cs.lookup(1);
    const n = icc instanceof PDFRawStream ? icc.dict.lookup(N('N')) : undefined;
    return n instanceof PDFNumber ? n.asNumber() : null;
  }
  return null;
}

export async function compressImages(bytes: Uint8Array, level: CompressLevel) {
  const doc = await PDFDocument.load(bytes);
  const longSidePt = Math.max(...doc.getPages().map((p) => Math.max(p.getWidth(), p.getHeight())));
  // 近似：按「图片铺满整页」估算显示尺寸。
  const maxPx = Math.ceil((longSidePt / 72) * level.maxDpi);
  const stats = { recoded: 0, skippedColorSpace: 0, skippedNotDct: 0, skippedNotSmaller: 0, failed: 0, nonDctImageBytes: 0, firstError: '' };
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(N('Subtype')) !== N('Image')) continue;
    const dict = obj.dict;
    if (!isDct(dict.lookup(N('Filter')))) {
      stats.skippedNotDct++;
      stats.nonDctImageBytes += obj.contents.length;
      continue;
    }
    const n = components(dict.lookup(N('ColorSpace')));
    // ⚠️ 别把 CMYK 也转了：sharp 输出的是 RGB，印刷稿会偏色。带 /Decode 的多半是 Adobe 反相 CMYK，同理。
    if ((n !== 1 && n !== 3) || dict.has(N('Decode'))) { stats.skippedColorSpace++; continue; }
    try {
      const img = sharp(obj.contents);
      const meta = await img.metadata();
      const w = meta.width ?? 0;
      const h = meta.height ?? 0;
      let pipeline = img.toColourspace(n === 1 ? 'b-w' : 'srgb');
      if (Math.max(w, h) > maxPx) pipeline = pipeline.resize(w >= h ? { width: maxPx } : { height: maxPx });
      const { data, info } = await pipeline.jpeg({ quality: level.quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      if (data.length >= obj.contents.length) { stats.skippedNotSmaller++; continue; }
      dict.set(N('Width'), PDFNumber.of(info.width));
      dict.set(N('Height'), PDFNumber.of(info.height));
      dict.set(N('BitsPerComponent'), PDFNumber.of(8));
      doc.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(data)));
      stats.recoded++;
    } catch (e) {
      // 认不出的 JPEG 保留原图，计数并记下第一条原因，不让一张坏图毁了整份文件
      stats.failed++;
      stats.firstError ||= String(e);
    }
  }
  return { out: await doc.save({ useObjectStreams: true }), stats };
}
