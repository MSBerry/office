import { describe, expect, it } from 'vitest';
import { computeWordStats, findMatchesInText } from './doc-tools.ts';

describe('word doc-tools helpers', () => {
  it('accurately counts characters, CJK characters, English words, and paragraphs', () => {
    const stats = computeWordStats('开卷办公 Kaijuan Office 2026 版本发布！', 3);
    expect(stats.cjkChars).toBe(8); // 开卷办公 + 版本发布
    expect(stats.englishWords).toBe(3); // Kaijuan, Office, 2026
    expect(stats.paragraphs).toBe(3);
    expect(stats.nonSpaceChars).toBeLessThan(stats.chars);
  });

  it('finds all non-overlapping matches with case sensitivity toggle', () => {
    expect(findMatchesInText('Hello hello HELLO', 'hello', false)).toEqual([
      { start: 0, end: 5 },
      { start: 6, end: 11 },
      { start: 12, end: 17 },
    ]);
    expect(findMatchesInText('Hello hello HELLO', 'hello', true)).toEqual([{ start: 6, end: 11 }]);
    expect(findMatchesInText('测试验证再验证', '验证', false)).toEqual([
      { start: 2, end: 4 },
      { start: 5, end: 7 },
    ]);
    expect(findMatchesInText('abc', '', false)).toEqual([]);
  });
});
