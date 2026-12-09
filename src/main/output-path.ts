// 设计 §6：合并/拆分/提取等输出绝不覆盖源文件；默认同目录「原名_操作.pdf」，重名自动加 ` (2)`。
import { existsSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';

/** 把任意字符串清洗成 Windows 安全的文件名片段。 */
export function sanitizeFilenamePart(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned === '' ? '未命名' : cleaned.slice(0, 80);
}

/** 在 dir 下按 stem + ext 找一个不存在的路径；重名时依次追加 ` (2)`、` (3)` …… */
export function uniqueOutputPath(
  dir: string,
  stem: string,
  ext = '.pdf',
  exists: (p: string) => boolean = existsSync,
): string {
  const safeStem = sanitizeFilenamePart(stem);
  const first = join(dir, `${safeStem}${ext}`);
  if (!exists(first)) return first;
  for (let n = 2; n < 10_000; n++) {
    const candidate = join(dir, `${safeStem} (${n})${ext}`);
    if (!exists(candidate)) return candidate;
  }
  return join(dir, `${safeStem} (${Date.now()})${ext}`);
}

/** 基于源文件路径生成同目录派生文件名：原名_操作.pdf（重名自动加 ` (2)`）。 */
export function defaultDerivedPath(
  sourcePath: string,
  operation: string,
  exists: (p: string) => boolean = existsSync,
): string {
  const dir = dirname(sourcePath);
  const ext = extname(sourcePath) || '.pdf';
  const base = basename(sourcePath, ext);
  return uniqueOutputPath(dir, `${base}_${operation}`, '.pdf', exists);
}
