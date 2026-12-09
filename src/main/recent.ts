export interface RecentEntry {
  path: string;
  openedAt: number;
}

export const RECENT_LIMIT = 20;

/**
 * 比较用的键。Windows 的路径大小写不敏感，而且用户给的路径可能用 / 也可能用 \，
 * 统一成小写反斜杠再比。存进列表的仍是用户这次给的原样写法。
 */
function key(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase();
}

export function addRecent(
  list: readonly RecentEntry[],
  path: string,
  now: number,
  limit = RECENT_LIMIT,
): RecentEntry[] {
  const k = key(path);
  return [{ path, openedAt: now }, ...list.filter((e) => key(e.path) !== k)].slice(0, limit);
}

export function removeRecent(list: readonly RecentEntry[], path: string): RecentEntry[] {
  const k = key(path);
  return list.filter((e) => key(e.path) !== k);
}
