// 签名图片预处理纯逻辑（设计 §7.3）：导入图片自动去白底 + 紧致裁切包围盒计算。
// 不依赖 DOM/Canvas，可在 Vitest 中直接用像素缓冲区验证。

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 去除签名照片/扫描件中的浅灰与白色底色，返回新的 RGBA 缓冲区：
 * - 接近白色的低饱和像素直接置为完全透明（alpha = 0）；
 * - 过渡灰边按亮度线性衰减透明度，保留笔迹边缘抗锯齿平滑度；
 * - 深色墨迹或彩色印章（高饱和度或低亮度）保持完整不透明。
 *
 * @param threshold 白色判定阈值（0-255，默认 235；越低去底越激进）
 */
export function removeWhiteBackground(
  rgba: Uint8ClampedArray,
  threshold = 235,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const clamped = Math.max(120, Math.min(252, Math.round(threshold)));
  const softStart = Math.max(0, clamped - 45);

  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3]!;
    if (a === 0) continue;
    const r = out[i]!;
    const g = out[i + 1]!;
    const b = out[i + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

    // 高饱和彩色笔迹（红章/蓝墨）不被当成白底
    if (chroma > 45 && luminance < 245) continue;

    if (luminance >= clamped && chroma <= 32) {
      out[i + 3] = 0;
    } else if (luminance > softStart && chroma <= 38) {
      const factor = (clamped - luminance) / (clamped - softStart);
      out[i + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
    }
  }
  return out;
}

/** 计算非透明像素的最小外接矩形（并向外保留 padding 像素边距）；若全透明则返回 null。 */
export function computeInkBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  padding = 4,
): PixelRect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = rgba[(y * width + x) * 4 + 3]!;
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  const x0 = Math.max(0, minX - padding);
  const y0 = Math.max(0, minY - padding);
  const x1 = Math.min(width - 1, maxX + padding);
  const y1 = Math.min(height - 1, maxY + padding);
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}
