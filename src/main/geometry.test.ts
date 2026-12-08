// 窗口几何记忆最常见的 bug：在副屏上关掉程序，拔掉副屏再开，窗口开到了看不见的坐标上。
import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZE, MIN_SIZE, isVisibleOn, resolveBounds } from './geometry.ts';

const PRIMARY = { bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const SECOND = { bounds: { x: -1920, y: 0, width: 1920, height: 1080 } };

describe('窗口位置决策', () => {
  // 钉住正常路径：位置还在屏幕里就原样用
  it('保存的位置还在屏幕里就原样用', () => {
    const saved = { x: 100, y: 80, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual(saved);
  });

  // 钉住本 Task 要防的那个 bug：副屏拔掉后不能把窗口开到屏幕外
  it('副屏拔掉后回落到主屏居中', () => {
    const saved = { x: -1800, y: 100, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual({
      x: 320, y: 140, width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height,
    });
  });

  // 钉住副屏还在时不要多管闲事
  it('副屏还在就照旧用负坐标', () => {
    const saved = { x: -1800, y: 100, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY, SECOND], PRIMARY)).toEqual(saved);
  });

  // 钉住「只露出一条边」也算找不到：别用「有交集」当判据
  it('只露出几十像素也算找不到', () => {
    const saved = { x: 1900, y: 1060, width: 1280, height: 800 };
    expect(isVisibleOn(saved, [PRIMARY])).toBe(false);
  });

  // 钉住第一次启动（没有保存过）
  it('没有保存过就用主屏居中的默认尺寸', () => {
    expect(resolveBounds(undefined, [PRIMARY], PRIMARY)).toEqual({
      x: 320, y: 140, width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height,
    });
  });

  // 钉住被人手工改小的状态文件不会让窗口小到没法用
  it('保存的尺寸比最小尺寸还小就撑到最小', () => {
    const saved = { x: 10, y: 10, width: 200, height: 100 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual({
      x: 10, y: 10, width: MIN_SIZE.width, height: MIN_SIZE.height,
    });
  });

  // 钉住屏幕比默认尺寸还小时不要开出一个超出屏幕的窗口
  it('屏幕比默认尺寸小就按屏幕来', () => {
    const small = { bounds: { x: 0, y: 0, width: 1024, height: 768 } };
    expect(resolveBounds(undefined, [small], small)).toEqual({ x: 0, y: 0, width: 1024, height: 768 });
  });
});
