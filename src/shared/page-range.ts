// 页码范围解析（打印、后续 M2 拆分/提取、M3 水印/页码、M4 转图共用）。
// 输入 1-based 页码字符串（如 "1-3, 5, 8-10"），输出去重后的 1-based 页码列表。
export type PageRangeResult =
  | { ok: true; pages: number[] }
  | { ok: false; error: string };

export function parsePageRange(input: string, totalPages: number): PageRangeResult {
  if (totalPages <= 0) return { ok: false, error: '文档没有页面' };
  const trimmed = input.trim();
  if (trimmed === '') {
    return { ok: true, pages: Array.from({ length: totalPages }, (_, i) => i + 1) };
  }

  const seen = new Set<number>();
  const pages: number[] = [];
  const parts = trimmed.split(/[,，]/);

  for (const raw of parts) {
    const token = raw.trim();
    if (token === '') return { ok: false, error: '页码范围包含空项，请检查多余逗号' };

    const single = /^\d+$/.exec(token);
    if (single !== null) {
      const n = Number(token);
      if (n < 1 || n > totalPages) {
        return { ok: false, error: `页码 ${n} 超出范围（共 ${totalPages} 页）` };
      }
      if (!seen.has(n)) {
        seen.add(n);
        pages.push(n);
      }
      continue;
    }

    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (range !== null) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
        return { ok: false, error: `页码范围 ${token} 超出总页数（共 ${totalPages} 页）` };
      }
      if (start > end) {
        return { ok: false, error: `起始页不能大于结束页：${token}` };
      }
      for (let n = start; n <= end; n++) {
        if (!seen.has(n)) {
          seen.add(n);
          pages.push(n);
        }
      }
      continue;
    }

    return { ok: false, error: `无法识别的页码格式：「${token}」` };
  }

  return { ok: true, pages };
}
