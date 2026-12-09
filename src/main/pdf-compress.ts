// PDF 压缩核心（设计 §7.4 + M0 第 8 项）：
// - 三档参数：轻度 200/85、中度 150/75（默认）、强力 100/45；
// - 只重编码 JPEG (DCTDecode) 和 8-bit RGB/灰度 FlateDecode 图像；
// - 严格跳过 CMYK、Indexed、Separation、Lab、/Decode、JBIG2、JPEG 2000，避免印刷稿偏色；
// - 压完反而变大或省不到 2% 时，标记 skipped=true，不输出新文件。
import { inflateSync } from 'node:zlib';
import sharp from 'sharp';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';

export type CompressPresetId = 'light' | 'medium' | 'strong';

export interface CompressLevel {
  maxDpi: number;
  quality: number;
}

export const COMPRESS_PRESETS: Record<CompressPresetId, CompressLevel> = {
  light: { maxDpi: 200, quality: 85 },
  medium: { maxDpi: 150, quality: 75 },
  strong: { maxDpi: 100, quality: 45 },
};

export interface CompressStats {
  recoded: number;
  recodedFlate: number;
  skippedColorSpace: number;
  skippedUnsupportedFilter: number;
  skippedNotSmaller: number;
  failed: number;
}

export interface CompressBytesResult {
  out: Uint8Array;
  beforeBytes: number;
  afterBytes: number;
  worthWriting: boolean;
  stats: CompressStats;
}

const N = (s: string) => PDFName.of(s);
const DCT = N('DCTDecode');
const FLATE = N('FlateDecode');

function singleFilterOf(filter: unknown): PDFName | null {
  if (filter instanceof PDFName) return filter;
  if (filter instanceof PDFArray && filter.size() === 1) {
    const first = filter.lookup(0);
    return first instanceof PDFName ? first : null;
  }
  return null;
}

/** 颜色分量数；认不出的色彩空间（Indexed、Separation、Lab……）返回 null，一律不碰。 */
function colorComponents(cs: unknown): number | null {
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

/** 设计 §7.4：「压完反而变大或基本没变，就不输出新文件」。节省不足 2% 或不足 1 KB 视为基本没变。 */
export function isWorthWritingCompressed(beforeBytes: number, afterBytes: number): boolean {
  if (beforeBytes <= 0 || afterBytes >= beforeBytes) return false;
  const saved = beforeBytes - afterBytes;
  const minSaved = Math.max(1024, Math.floor(beforeBytes * 0.02));
  return saved >= minSaved;
}

export async function compressPdfBytes(
  bytes: Uint8Array,
  level: CompressLevel,
  options: { isCancelled?: () => boolean; onProgress?: (percent: number) => void } = {},
): Promise<CompressBytesResult> {
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages();
  const longSidePt =
    pages.length > 0 ? Math.max(...pages.map((p) => Math.max(p.getWidth(), p.getHeight()))) : 842;
  const maxPx = Math.max(100, Math.ceil((longSidePt / 72) * level.maxDpi));

  const stats: CompressStats = {
    recoded: 0,
    recodedFlate: 0,
    skippedColorSpace: 0,
    skippedUnsupportedFilter: 0,
    skippedNotSmaller: 0,
    failed: 0,
  };

  const entries = doc.context.enumerateIndirectObjects();
  const images = entries.filter(
    ([, obj]) => obj instanceof PDFRawStream && obj.dict.lookup(N('Subtype')) === N('Image'),
  );

  for (let i = 0; i < images.length; i++) {
    if (options.isCancelled?.()) {
      throw new Error('CANCELLED');
    }
    if (images.length > 0) {
      options.onProgress?.(Math.round(((i + 1) / images.length) * 85));
    }

    const [ref, rawObj] = images[i]!;
    const obj = rawObj as PDFRawStream;
    const dict = obj.dict;
    const filter = singleFilterOf(dict.lookup(N('Filter')));

    if (filter !== DCT && filter !== FLATE) {
      stats.skippedUnsupportedFilter++;
      continue;
    }

    // 跳过 ImageMask、/Mask 或带 /Decode（常见于反相 CMYK），以及带软蒙版且尺寸会变化的特殊图
    if (dict.has(N('Decode')) || dict.has(N('ImageMask')) || dict.has(N('Mask'))) {
      stats.skippedColorSpace++;
      continue;
    }

    const n = colorComponents(dict.lookup(N('ColorSpace')));
    if (n !== 1 && n !== 3) {
      stats.skippedColorSpace++;
      continue;
    }

    try {
      if (filter === DCT) {
        const img = sharp(obj.contents);
        const meta = await img.metadata();
        const w = meta.width ?? 0;
        const h = meta.height ?? 0;
        if (w <= 0 || h <= 0) continue;

        let pipeline = img.toColourspace(n === 1 ? 'b-w' : 'srgb');
        // 若带 SMask 软蒙版，保持原尺寸只降 JPEG 质量，防止蒙版与主图比例错位
        if (!dict.has(N('SMask')) && Math.max(w, h) > maxPx) {
          pipeline = pipeline.resize(w >= h ? { width: maxPx } : { height: maxPx });
        }
        const { data, info } = await pipeline
          .jpeg({ quality: level.quality, mozjpeg: true })
          .toBuffer({ resolveWithObject: true });

        if (data.length >= obj.contents.length) {
          stats.skippedNotSmaller++;
          continue;
        }
        dict.set(N('Width'), PDFNumber.of(info.width));
        dict.set(N('Height'), PDFNumber.of(info.height));
        dict.set(N('BitsPerComponent'), PDFNumber.of(8));
        doc.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(data)));
        stats.recoded++;
      } else if (filter === FLATE) {
        // 仅处理标准无 Predictor 的 8-bit RGB/灰度 Flate 图像（避免 PNG Predictor 解码失真）
        if (dict.has(N('DecodeParms'))) {
          stats.skippedUnsupportedFilter++;
          continue;
        }
        const bpc = dict.lookup(N('BitsPerComponent'));
        const wObj = dict.lookup(N('Width'));
        const hObj = dict.lookup(N('Height'));
        if (
          !(bpc instanceof PDFNumber) ||
          bpc.asNumber() !== 8 ||
          !(wObj instanceof PDFNumber) ||
          !(hObj instanceof PDFNumber)
        ) {
          stats.skippedUnsupportedFilter++;
          continue;
        }
        const w = wObj.asNumber();
        const h = hObj.asNumber();
        const rawPixels = inflateSync(obj.contents);
        if (rawPixels.byteLength !== w * h * n) {
          stats.skippedUnsupportedFilter++;
          continue;
        }

        let pipeline = sharp(rawPixels, { raw: { width: w, height: h, channels: n as 1 | 3 } }).toColourspace(
          n === 1 ? 'b-w' : 'srgb',
        );
        if (!dict.has(N('SMask')) && Math.max(w, h) > maxPx) {
          pipeline = pipeline.resize(w >= h ? { width: maxPx } : { height: maxPx });
        }
        const { data, info } = await pipeline
          .jpeg({ quality: level.quality, mozjpeg: true })
          .toBuffer({ resolveWithObject: true });

        if (data.length >= obj.contents.length) {
          stats.skippedNotSmaller++;
          continue;
        }
        dict.set(N('Filter'), DCT);
        dict.set(N('Width'), PDFNumber.of(info.width));
        dict.set(N('Height'), PDFNumber.of(info.height));
        dict.set(N('BitsPerComponent'), PDFNumber.of(8));
        dict.set(N('ColorSpace'), n === 1 ? N('DeviceGray') : N('DeviceRGB'));
        doc.context.assign(ref, PDFRawStream.of(dict, new Uint8Array(data)));
        stats.recoded++;
        stats.recodedFlate++;
      }
    } catch {
      stats.failed++;
    }
  }

  options.onProgress?.(95);
  const out = await doc.save({ useObjectStreams: true });
  options.onProgress?.(100);
  return {
    out,
    beforeBytes: bytes.byteLength,
    afterBytes: out.byteLength,
    worthWriting: isWorthWritingCompressed(bytes.byteLength, out.byteLength),
    stats,
  };
}
