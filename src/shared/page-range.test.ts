// 页码范围解析服务于打印、拆分、水印、转图；写错会导致多打、漏打或越界崩溃。
import { describe, expect, it } from 'vitest';
import { parsePageRange } from './page-range.ts';

describe('页码范围解析', () => {
  // 钉住空输入表示全部页
  it('空字符串返回全部页', () => {
    expect(parsePageRange('', 4)).toEqual({ ok: true, pages: [1, 2, 3, 4] });
    expect(parsePageRange('   ', 2)).toEqual({ ok: true, pages: [1, 2] });
  });

  // 钉住单页、区间与中文逗号混写
  it('支持单页、区间与中文逗号并去重', () => {
    expect(parsePageRange('1-3， 5, 2, 8-10', 12)).toEqual({
      ok: true,
      pages: [1, 2, 3, 5, 8, 9, 10],
    });
  });

  // 钉住越界页码必须报错，不能静默截断
  it('越界页码返回错误', () => {
    expect(parsePageRange('0', 10).ok).toBe(false);
    expect(parsePageRange('11', 10).ok).toBe(false);
    expect(parsePageRange('1-15', 10).ok).toBe(false);
  });

  // 钉住倒序区间必须报错
  it('倒序区间返回错误', () => {
    expect(parsePageRange('5-3', 10).ok).toBe(false);
  });

  // 钉住非法字符与多余逗号必须报错
  it('非法字符或多余逗号返回错误', () => {
    expect(parsePageRange('1, , 3', 10).ok).toBe(false);
    expect(parsePageRange('abc', 10).ok).toBe(false);
    expect(parsePageRange('1-2-3', 10).ok).toBe(false);
  });
});
