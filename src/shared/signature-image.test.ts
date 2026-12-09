// 签名图片自动去白底与紧致裁切包围盒单测。
import { describe, expect, it } from 'vitest';
import { computeInkBounds, removeWhiteBackground } from './signature-image.ts';

describe('签名图片自动去白底与裁切', () => {
  // 钉住纯白底变成完全透明、黑墨与红印章像素保留不透明
  it('自动去白底清除纯白像素并保留深色墨迹与红章笔迹', () => {
    // 3x1 像素：纯白背景、黑色笔迹、红色印章
    const pixels = new Uint8ClampedArray([
      252, 252, 250, 255,
      20, 20, 25, 255,
      210, 30, 30, 255,
    ]);
    const cleaned = removeWhiteBackground(pixels, 235);
    expect(cleaned[3]).toBe(0);
    expect(cleaned[7]).toBe(255);
    expect(cleaned[11]).toBe(255);
  });

  // 钉住包围盒准确紧贴非透明笔迹并在全透明画布时返回 null
  it('非透明笔迹外接矩形计算正确，全透明画布返回 null', () => {
    const empty = new Uint8ClampedArray(10 * 10 * 4);
    expect(computeInkBounds(empty, 10, 10, 2)).toBeNull();

    const buf = new Uint8ClampedArray(20 * 20 * 4);
    // 在 (5,6) 和 (10,12) 处点两个不透明像素
    buf[(6 * 20 + 5) * 4 + 3] = 255;
    buf[(12 * 20 + 10) * 4 + 3] = 255;
    expect(computeInkBounds(buf, 20, 20, 1)).toEqual({ x: 4, y: 5, width: 8, height: 9 });
  });
});
