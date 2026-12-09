// 三种拆分规则单测（设计 §9 明确要求覆盖）。
import { describe, expect, it } from 'vitest';
import { planSplitByBookmarks, planSplitByChunk, planSplitByRanges } from './split-plan.ts';

describe('PDF 拆分规则', () => {
  // 钉住每 N 页一份：余数页不能丢
  it('按每 N 页一份切分且保留尾页余数', () => {
    const res = planSplitByChunk(7, 3);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.parts.map((p) => p.pages)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    }
    expect(planSplitByChunk(7, 0).ok).toBe(false);
  });

  // 钉住按页码范围每段各自出一份
  it('按页码范围把每段拆成独立输出文件', () => {
    const res = planSplitByRanges(12, '1-3, 5，8-10');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.parts.map((p) => p.pages)).toEqual([[1, 2, 3], [5], [8, 9, 10]]);
    }
    expect(planSplitByRanges(12, '1-20').ok).toBe(false);
  });

  // 钉住按一级书签拆分：保留封面前置页、同页重复书签去重
  it('按一级书签拆分保留前置页并去重同页书签', () => {
    const res = planSplitByBookmarks(10, [
      { title: '第一章', page: 3 },
      { title: '第一章同页副标题', page: 3 },
      { title: '第二章', page: 7 },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.parts.map((p) => p.pages)).toEqual([[1, 2], [3, 4, 5, 6], [7, 8, 9, 10]]);
      expect(res.parts[0]?.label).toContain('前置页');
      expect(res.parts[1]?.label).toContain('第一章');
      expect(res.parts[2]?.label).toContain('第二章');
    }
    expect(planSplitByBookmarks(10, []).ok).toBe(false);
  });
});
