// 拆分规则（设计 §7.2）：
// 1. 每 N 页一份
// 2. 按页码范围（每段输出一份，如 `1-3, 5, 8-10` → 3 份）
// 3. 按一级书签（每个一级书签切一份，首页到首个书签前若有封面页也保留）
import { parsePageRange } from './page-range.ts';

export interface SplitPart {
  /** 输出文件名后缀提示（如 `001` 或书签标题）。 */
  label: string;
  /** 1-based 页码列表。 */
  pages: number[];
}

export type SplitPlanResult =
  | { ok: true; parts: SplitPart[] }
  | { ok: false; error: string };

export interface TopBookmark {
  title: string;
  /** 1-based 目标页码。 */
  page: number;
}

function pad(n: number, total: number): string {
  const width = Math.max(3, String(total).length);
  return String(n).padStart(width, '0');
}

export function planSplitByChunk(totalPages: number, chunkSize: number): SplitPlanResult {
  if (totalPages <= 0) return { ok: false, error: '文档没有页面' };
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    return { ok: false, error: '每份页数必须是大于 0 的整数' };
  }
  const parts: SplitPart[] = [];
  const totalParts = Math.ceil(totalPages / chunkSize);
  for (let start = 1, idx = 1; start <= totalPages; start += chunkSize, idx++) {
    const end = Math.min(totalPages, start + chunkSize - 1);
    const pages: number[] = [];
    for (let p = start; p <= end; p++) pages.push(p);
    parts.push({ label: pad(idx, totalParts), pages });
  }
  return { ok: true, parts };
}

/**
 * 按页码范围拆分：逗号（中英文）或分号隔开的每一段各自输出一个新文件。
 * 例如 `1-3, 5, 8-10` 输出 3 份：[1,2,3]、[5]、[8,9,10]。
 */
export function planSplitByRanges(totalPages: number, spec: string): SplitPlanResult {
  if (totalPages <= 0) return { ok: false, error: '文档没有页面' };
  const rawSegments = spec
    .split(/[,，;；]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  if (rawSegments.length === 0) {
    return { ok: false, error: '请输入页码范围，例如 1-3, 5, 8-10' };
  }
  const parts: SplitPart[] = [];
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i]!;
    const parsed = parsePageRange(seg, totalPages);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    parts.push({ label: `${pad(i + 1, rawSegments.length)}_p${seg.replace(/\s+/g, '')}`, pages: parsed.pages });
  }
  return { ok: true, parts };
}

/**
 * 按一级书签拆分：按目标页码升序排列，同一页多个书签取第一个；
 * 若第一个书签不是从第 1 页开始，先把前置页（如封面/目录）单独保留为第一份。
 */
export function planSplitByBookmarks(totalPages: number, bookmarks: readonly TopBookmark[]): SplitPlanResult {
  if (totalPages <= 0) return { ok: false, error: '文档没有页面' };
  const valid = bookmarks
    .filter((b) => Number.isInteger(b.page) && b.page >= 1 && b.page <= totalPages)
    .sort((a, b) => a.page - b.page);

  // 同一起始页只保留第一个书签，避免切出空文件
  const uniqueStarts: TopBookmark[] = [];
  for (const b of valid) {
    if (uniqueStarts.length === 0 || uniqueStarts[uniqueStarts.length - 1]!.page !== b.page) {
      uniqueStarts.push(b);
    }
  }
  if (uniqueStarts.length === 0) {
    return { ok: false, error: '文档没有可用于拆分的一级书签' };
  }

  const rawParts: { title: string; start: number; end: number }[] = [];
  if (uniqueStarts[0]!.page > 1) {
    rawParts.push({ title: '前置页', start: 1, end: uniqueStarts[0]!.page - 1 });
  }
  for (let i = 0; i < uniqueStarts.length; i++) {
    const cur = uniqueStarts[i]!;
    const next = uniqueStarts[i + 1];
    const end = next === undefined ? totalPages : next.page - 1;
    rawParts.push({ title: cur.title.trim() || `书签${i + 1}`, start: cur.page, end });
  }

  const parts: SplitPart[] = rawParts.map((item, idx) => {
    const pages: number[] = [];
    for (let p = item.start; p <= item.end; p++) pages.push(p);
    return { label: `${pad(idx + 1, rawParts.length)}_${item.title}`, pages };
  });
  return { ok: true, parts };
}
