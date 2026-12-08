// 闸门的判据。放过一个 GPL 就意味着整个安装包得按 GPL 发布（设计 §2），
// 所以宁可多拦（要人确认），绝不能少拦。
import { describe, expect, it } from 'vitest';
import { classify } from './classify.ts';

describe('SPDX 表达式分类', () => {
  // 钉住常见宽松许可证一律放过
  it('常见宽松许可证放过', () => {
    for (const expr of ['MIT', 'ISC', '0BSD', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', 'CC0-1.0']) {
      expect(classify(expr)).toBe('permissive');
    }
  });

  // 钉住「随便挑一支都行」的双许可：有宽松分支就能过
  it('双许可里有宽松分支就放过', () => {
    expect(classify('(MIT OR CC0-1.0)')).toBe('permissive');
  });

  // 钉住异常条款只会放宽，不该因为没见过就拦下
  it('WITH 异常条款不影响判断', () => {
    expect(classify('Apache-2.0 WITH LLVM-exception')).toBe('permissive');
  });

  // 钉住强 copyleft 直接拒，而且白名单也救不了
  it('GPL 与 AGPL 直接拒', () => {
    expect(classify('GPL-3.0-only')).toBe('deny');
    expect(classify('GPL-2.0')).toBe('deny');
    expect(classify('AGPL-3.0')).toBe('deny');
  });

  // 钉住 \bGPL\b 不会把 LGPL 也误判成强 copyleft——两者义务完全不同
  it('LGPL 判成要人确认，不是直接拒', () => {
    expect(classify('LGPL-3.0-or-later')).toBe('review');
  });

  // 钉住本仓库的真实样本：sharp 的 Windows 二进制。AND 表示义务叠加，必须人确认
  it('sharp 的 AND 组合判成要人确认', () => {
    expect(classify('Apache-2.0 AND LGPL-3.0-or-later')).toBe('review');
    expect(classify('Apache-2.0 AND LGPL-3.0-or-later AND MIT')).toBe('review');
  });

  // 钉住「可以挑 MIT 但得有人记下挑了哪支」
  it('含 GPL 的双许可判成要人确认', () => {
    expect(classify('(GPL-2.0 OR MIT)')).toBe('review');
  });

  // 钉住缺失与未知绝不能当通过——静默放过等于闸门没装
  it('缺失与未知都要人确认', () => {
    expect(classify(undefined)).toBe('review');
    expect(classify('')).toBe('review');
    expect(classify('UNLICENSED')).toBe('review');
    expect(classify('UNKNOWN')).toBe('review');
    expect(classify('SEE LICENSE IN LICENSE.md')).toBe('review');
  });

  // 钉住没见过的名字走人确认，不走放过
  it('没见过的许可证要人确认', () => {
    expect(classify('WTFPL')).toBe('review');
  });
});
