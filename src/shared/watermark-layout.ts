// 水印与页码排版纯逻辑（设计 §7.3）：颜色解析、居中/平铺锚点计算、页码格式替换与六方位坐标。

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export type PageNumberPosition =
  | 'bottom-center'
  | 'bottom-left'
  | 'bottom-right'
  | 'top-center'
  | 'top-left'
  | 'top-right';

export interface TextWatermarkOptions {
  kind: 'text';
  text: string;
  fontSize: number;
  color: string;
  opacity: number;
  angle: number;
  tile: boolean;
  pageRange?: string;
}

export interface ImageWatermarkOptions {
  kind: 'image';
  imageBytes: Uint8Array;
  widthPercent: number;
  opacity: number;
  angle: number;
  tile: boolean;
  pageRange?: string;
}

export type WatermarkOptions = TextWatermarkOptions | ImageWatermarkOptions;

export interface PageNumberOptions {
  template: string;
  position: PageNumberPosition;
  startNumber: number;
  fontSize: number;
  color: string;
  marginPt?: number;
  pageRange?: string;
}

export interface Point2D {
  x: number;
  y: number;
}

/** 将 `#rrggbb` 或 `#rgb` 解析为 PDF `[0, 1]` RGB 分量；非法格式回退为深灰。 */
export function parseHexColor(hex: string): RgbColor {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned[0]! + cleaned[0]!, 16) / 255;
    const g = Number.parseInt(cleaned[1]! + cleaned[1]!, 16) / 255;
    const b = Number.parseInt(cleaned[2]! + cleaned[2]!, 16) / 255;
    return { r, g, b };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
    const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
    const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
    return { r, g, b };
  }
  return { r: 0.35, g: 0.35, b: 0.35 };
}

/**
 * 计算水印在单页上的中心坐标列表（PDF 左下角原点）：
 * - 居中模式返回页面几何中心 1 个点；
 * - 平铺模式按水平/垂直步距铺满页面并交错行偏移，避免单调重叠。
 */
export function computeWatermarkCenters(
  pageWidth: number,
  pageHeight: number,
  tile: boolean,
  tileSpanX: number,
  tileSpanY: number,
): Point2D[] {
  if (!tile) {
    return [{ x: pageWidth / 2, y: pageHeight / 2 }];
  }
  const stepX = Math.max(80, Math.min(pageWidth * 0.85, tileSpanX));
  const stepY = Math.max(70, Math.min(pageHeight * 0.85, tileSpanY));
  const points: Point2D[] = [];
  let row = 0;
  for (let y = stepY * 0.5; y < pageHeight + stepY * 0.25; y += stepY, row++) {
    const offsetX = row % 2 === 1 ? stepX * 0.5 : 0;
    for (let x = stepX * 0.4 + offsetX; x < pageWidth + stepX * 0.25; x += stepX) {
      points.push({ x, y });
    }
  }
  return points.length > 0 ? points : [{ x: pageWidth / 2, y: pageHeight / 2 }];
}

/**
 * 给定元素中心点 `(cx, cy)`、宽高 `(w, h)` 和逆时针旋转角度 `angleDeg`，
 * 反算 `drawText` / `drawImage` 所需的左下角原点坐标，使旋转后视觉中心精确落在 `(cx, cy)`。
 */
export function rotatedOriginForCenter(
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleDeg: number,
): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  return {
    x: cx - (hw * cos - hh * sin),
    y: cy - (hw * sin + hh * cos),
  };
}

/** 页码模板格式化，支持 `{n}`（当前编号）与 `{total}`（总计页数）。 */
export function formatPageNumber(template: string, pageNum: number, totalPages: number): string {
  const tpl = template.trim() === '' ? '第 {n} 页 共 {total} 页' : template;
  return tpl.replace(/\{n\}/g, String(pageNum)).replace(/\{total\}/g, String(totalPages));
}

/** 计算页码文字左下角坐标（PDF 左下角原点）。 */
export function computePageNumberOrigin(
  pageWidth: number,
  pageHeight: number,
  position: PageNumberPosition,
  textWidth: number,
  fontSize: number,
  marginPt = 28,
): Point2D {
  const safeMargin = Math.max(8, marginPt);
  let x: number;
  if (position.endsWith('left')) {
    x = safeMargin;
  } else if (position.endsWith('right')) {
    x = Math.max(safeMargin, pageWidth - safeMargin - textWidth);
  } else {
    x = Math.max(safeMargin, (pageWidth - textWidth) / 2);
  }

  const y = position.startsWith('top')
    ? Math.max(safeMargin, pageHeight - safeMargin - fontSize)
    : safeMargin;

  return { x, y };
}
