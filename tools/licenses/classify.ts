export type LicenseClass = 'permissive' | 'review' | 'deny';

const PERMISSIVE = new Set(
  [
    'MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0',
    'OFL-1.1', 'SIL-OFL-1.1', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'BlueOak-1.0.0', 'Zlib',
  ].map((s) => s.toUpperCase()),
);

const isStrongCopyleft = (term: string): boolean => /^A?GPL(-|$)/i.test(term);
const isCopyleft = (term: string): boolean => /GPL/i.test(term);
const isPermissive = (term: string): boolean => PERMISSIVE.has(term.toUpperCase());

/**
 * 把 SPDX 表达式拆成若干「必须同时满足」的组，每组内是可以任选其一的分支。
 * `WITH <异常>` 先去掉：异常条款只会放宽条件，不影响判断。
 */
export function parseGroups(expr: string): string[][] {
  return expr
    .replace(/\s+WITH\s+[^\s()]+/gi, '')
    .replace(/[()]/g, ' ')
    .split(/\s+AND\s+/i)
    .map((group) =>
      group
        .split(/\s+OR\s+/i)
        .map((term) => term.trim())
        .filter((term) => term !== ''),
    )
    .filter((group) => group.length > 0);
}

export function classify(expr: string | undefined): LicenseClass {
  const raw = (expr ?? '').trim();
  if (raw === '' || /^(UNKNOWN|UNLICENSED)$/i.test(raw) || /^SEE LICENSE IN/i.test(raw)) return 'review';

  const groups = parseGroups(raw);
  if (groups.length === 0) return 'review';

  // 某一组里所有分支都是强 copyleft → 没得挑，整个安装包就得按 GPL 发布。直接拒，白名单也不收。
  if (groups.some((group) => group.every(isStrongCopyleft))) return 'deny';
  // 出现任何 copyleft（含 LGPL）→ 有义务要履行，必须有人确认并记下来
  if (groups.some((group) => group.some(isCopyleft))) return 'review';
  // 每一组都有宽松分支可选 → 过
  return groups.every((group) => group.some(isPermissive)) ? 'permissive' : 'review';
}
