// 决定这次开窗用什么位置。只做纯计算，不碰 electron，方便单测。
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  bounds: Bounds;
}

export const DEFAULT_SIZE = { width: 1280, height: 800 } as const;
export const MIN_SIZE = { width: 960, height: 600 } as const;

/** 至少要露出这么多像素才算用户找得到这个窗口。 */
const VISIBLE_MARGIN = 80;

/** 保存的位置是否还落在某块屏幕上。用「重叠面积够大」判，不能用「有交集」。 */
export function isVisibleOn(saved: Bounds, displays: readonly DisplayLike[]): boolean {
  return displays.some(({ bounds: b }) => {
    const overlapX = Math.min(saved.x + saved.width, b.x + b.width) - Math.max(saved.x, b.x);
    const overlapY = Math.min(saved.y + saved.height, b.y + b.height) - Math.max(saved.y, b.y);
    return overlapX >= VISIBLE_MARGIN && overlapY >= VISIBLE_MARGIN;
  });
}

export function resolveBounds(
  saved: Bounds | undefined,
  displays: readonly DisplayLike[],
  primary: DisplayLike,
): Bounds {
  if (saved !== undefined && isVisibleOn(saved, displays)) {
    return {
      x: saved.x,
      y: saved.y,
      width: Math.max(saved.width, MIN_SIZE.width),
      height: Math.max(saved.height, MIN_SIZE.height),
    };
  }
  const p = primary.bounds;
  const width = Math.min(DEFAULT_SIZE.width, p.width);
  const height = Math.min(DEFAULT_SIZE.height, p.height);
  return {
    x: Math.round(p.x + (p.width - width) / 2),
    y: Math.round(p.y + (p.height - height) / 2),
    width,
    height,
  };
}
