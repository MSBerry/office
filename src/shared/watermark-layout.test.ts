// 水印颜色解析、居中/平铺布局、旋转中心反算与页码格式/六方位坐标单测。
import { describe, expect, it } from 'vitest';
import {
  computePageNumberOrigin,
  computeWatermarkCenters,
  formatPageNumber,
  parseHexColor,
  rotatedOriginForCenter,
} from './watermark-layout.ts';

describe('水印与页码排版纯逻辑', () => {
  // 钉住 6 位与 3 位十六进制色值准确映射为 [0,1] RGB，非法输入不抛错且有安全回退
  it('十六进制颜色解析支持 6 位/3 位并对非法值安全回退', () => {
    expect(parseHexColor('#ff0000')).toEqual({ r: 1, g: 0, b: 0 });
    expect(parseHexColor('#0f0')).toEqual({ r: 0, g: 1, b: 0 });
    const fallback = parseHexColor('not-a-color');
    expect(fallback.r).toBeGreaterThan(0);
    expect(fallback.r).toBeLessThan(1);
  });

  // 钉住居中水印仅生成页心 1 点，平铺水印铺满整页且所有中心落在有效范围内
  it('水印锚点在居中模式返回单点、平铺模式生成网格多点', () => {
    const center = computeWatermarkCenters(595, 842, false, 200, 140);
    expect(center).toEqual([{ x: 297.5, y: 421 }]);

    const tiled = computeWatermarkCenters(595, 842, true, 180, 140);
    expect(tiled.length).toBeGreaterThanOrEqual(8);
    expect(tiled.every((p) => p.x > 0 && p.y > 0)).toBe(true);
  });

  // 钉住旋转后的元素中心与目标 (cx, cy) 精确重合
  it('旋转原点反算使 0 度与 90 度旋转后视觉中心不变', () => {
    expect(rotatedOriginForCenter(300, 400, 100, 40, 0)).toEqual({ x: 250, y: 380 });
    const rot90 = rotatedOriginForCenter(300, 400, 100, 40, 90);
    expect(rot90.x).toBeCloseTo(320, 5);
    expect(rot90.y).toBeCloseTo(350, 5);
  });

  // 钉住页码模板替换 {n}/{total} 且六方位坐标对称准确
  it('页码格式替换与六方位坐标计算准确', () => {
    expect(formatPageNumber('第 {n} 页 共 {total} 页', 3, 12)).toBe('第 3 页 共 12 页');
    expect(formatPageNumber('', 1, 5)).toBe('第 1 页 共 5 页');

    const bc = computePageNumberOrigin(600, 800, 'bottom-center', 80, 10, 28);
    expect(bc).toEqual({ x: 260, y: 28 });

    const tr = computePageNumberOrigin(600, 800, 'top-right', 80, 10, 28);
    expect(tr).toEqual({ x: 492, y: 762 });
  });
});
