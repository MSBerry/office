// 标签栏拖拽排序、关标签焦点落点与内存温和提示的纯逻辑单测。
import { describe, expect, it } from 'vitest';
import {
  LARGE_FILE_BYTES,
  memoryNoticeForTabs,
  nextActiveAfterClose,
  normalizePathKey,
  reorderTabs,
  type TabItem,
} from './tabs.ts';

function makeTab(id: string, sizeBytes = 1024): TabItem {
  return { id, kind: 'pdf', path: `C:\\${id}.pdf`, name: `${id}.pdf`, url: `kaijuan-file://${id}`, token: id, sizeBytes };
}

describe('标签栏纯逻辑', () => {
  // 钉住拖拽重排把目标移到指定位置且不修改原数组
  it('拖拽重排按目标位置移动标签', () => {
    const tabs = [makeTab('a'), makeTab('b'), makeTab('c')];
    expect(reorderTabs(tabs, 'c', 'a').map((t) => t.id)).toEqual(['c', 'a', 'b']);
    expect(reorderTabs(tabs, 'a', 'c').map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(tabs.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  // 钉住关闭当前标签后依次落到右侧、左侧、首页
  it('关闭当前标签后焦点正确转移', () => {
    const tabs = [makeTab('a'), makeTab('b'), makeTab('c')];
    expect(nextActiveAfterClose(tabs, 'b', 'b')).toBe('c');
    expect(nextActiveAfterClose(tabs, 'c', 'c')).toBe('b');
    expect(nextActiveAfterClose([makeTab('a')], 'a', 'a')).toBe('home');
    expect(nextActiveAfterClose(tabs, 'a', 'c')).toBe('c');
  });

  // 钉住 M1b 内存 spike 判据：开到第 8 份普通文件或第 4 份大文件才提示
  it('达到 8 份文档或 4 份大文件时给出温和提示', () => {
    const seven = Array.from({ length: 7 }, (_, i) => makeTab(`f${i}`));
    expect(memoryNoticeForTabs(seven)).toBeNull();
    expect(memoryNoticeForTabs([...seven, makeTab('f7')])).toContain('8 份文档');

    const threeLarge = Array.from({ length: 3 }, (_, i) => makeTab(`big${i}`, LARGE_FILE_BYTES));
    expect(memoryNoticeForTabs(threeLarge)).toBeNull();
    expect(memoryNoticeForTabs([...threeLarge, makeTab('big3', LARGE_FILE_BYTES)])).toContain('4 份大文件');
  });

  // 钉住 Windows 路径大小写与斜杠归一，防止同一文件开两个标签
  it('Windows 路径大小写与斜杠方向归一', () => {
    expect(normalizePathKey('F:/Docs/A.PDF')).toBe(normalizePathKey('f:\\docs\\a.pdf'));
  });
});
