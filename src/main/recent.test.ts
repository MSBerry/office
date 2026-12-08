// 最近文件的两个坑：同一个文件因为大小写或斜杠不同被记成两条；列表无上限越用越长。
import { describe, expect, it } from 'vitest';
import { RECENT_LIMIT, addRecent, removeRecent } from './recent.ts';

describe('最近文件列表', () => {
  // 钉住基本行为：新打开的排最前
  it('新打开的排最前', () => {
    const list = addRecent([{ path: 'C:\\a.pdf', openedAt: 1 }], 'C:\\b.pdf', 2);
    expect(list.map((e) => e.path)).toEqual(['C:\\b.pdf', 'C:\\a.pdf']);
  });

  // 钉住去重：重复打开同一个文件只能有一条，且移到最前
  it('重复打开同一文件只留一条并移到最前', () => {
    const list = addRecent(
      [{ path: 'C:\\a.pdf', openedAt: 1 }, { path: 'C:\\b.pdf', openedAt: 2 }],
      'C:\\a.pdf',
      3,
    );
    expect(list.map((e) => e.path)).toEqual(['C:\\a.pdf', 'C:\\b.pdf']);
  });

  // 钉住 Windows 的现实：大小写和斜杠方向不同是同一个文件
  it('大小写与斜杠方向不同视为同一文件', () => {
    const list = addRecent([{ path: 'C:\\Docs\\A.pdf', openedAt: 1 }], 'c:/docs/a.pdf', 2);
    expect(list).toHaveLength(1);
    expect(list[0]?.path).toBe('c:/docs/a.pdf'); // 存回用户这次给的原样写法
  });

  // 钉住上限：超出就截掉最旧的
  it('超过上限截掉最旧的', () => {
    const many = Array.from({ length: RECENT_LIMIT }, (_, i) => ({ path: `C:\\f${i}.pdf`, openedAt: i }));
    const list = addRecent(many, 'C:\\new.pdf', 999);
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]?.path).toBe('C:\\new.pdf');
    expect(list.some((e) => e.path === `C:\\f${RECENT_LIMIT - 1}.pdf`)).toBe(false);
  });

  // 钉住移除也按同一套路径比较规则，否则界面上点了移除却移不掉
  it('移除时大小写不敏感', () => {
    expect(removeRecent([{ path: 'C:\\A.pdf', openedAt: 1 }], 'c:\\a.pdf')).toEqual([]);
  });

  // 钉住移除不存在的条目不报错、不改动列表
  it('移除不存在的条目不改动列表', () => {
    const list = [{ path: 'C:\\a.pdf', openedAt: 1 }];
    expect(removeRecent(list, 'C:\\zzz.pdf')).toEqual(list);
  });
});
