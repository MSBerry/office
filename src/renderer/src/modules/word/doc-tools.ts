/**
 * W3 文字文档纯逻辑工具：字数/中文字/英文词/段落统计、标题大纲提取与全文查找匹配定位。
 */
import type { Node as PmNode } from '@tiptap/pm/model';

export interface WordDocStats {
  chars: number;
  nonSpaceChars: number;
  cjkChars: number;
  englishWords: number;
  paragraphs: number;
}

export interface OutlineHeadingItem {
  id: string;
  level: number;
  text: string;
  pos: number;
}

export interface TextMatchRange {
  from: number;
  to: number;
}

export function computeWordStats(text: string, paragraphCount: number): WordDocStats {
  const chars = text.length;
  const nonSpaceChars = text.replace(/\s+/g, '').length;
  const cjkMatches = text.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const enMatches = text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  const englishWords = enMatches ? enMatches.length : 0;
  return {
    chars,
    nonSpaceChars,
    cjkChars,
    englishWords,
    paragraphs: Math.max(0, paragraphCount),
  };
}

export function countDocParagraphs(doc: PmNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === 'paragraph' || node.type.name === 'heading') {
      if (node.textContent.trim() !== '') count++;
    }
  });
  return count;
}

export function extractOutlineFromDoc(doc: PmNode): OutlineHeadingItem[] {
  const items: OutlineHeadingItem[] = [];
  let seq = 0;
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text !== '') {
        seq += 1;
        const level = Number(node.attrs.level ?? 1);
        items.push({ id: `h-${seq}-${pos}`, level, text, pos });
      }
    }
  });
  return items;
}

export function findMatchesInText(
  haystack: string,
  query: string,
  caseSensitive = false,
): Array<{ start: number; end: number }> {
  if (query === '') return [];
  const src = caseSensitive ? haystack : haystack.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const out: Array<{ start: number; end: number }> = [];
  let idx = 0;
  while (idx <= src.length - needle.length) {
    const found = src.indexOf(needle, idx);
    if (found < 0) break;
    out.push({ start: found, end: found + needle.length });
    idx = found + needle.length;
  }
  return out;
}

/** 在 ProseMirror 文档中精确查找所有匹配区间（支持跨段落与表格单元格）。 */
export function findMatchesInDoc(doc: PmNode, query: string, caseSensitive = false): TextMatchRange[] {
  if (query === '') return [];
  const results: TextMatchRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // 将同一 textblock 内的连续文本节点拼成段内字符串，保留每个字符对应的文档绝对 pos
    let blockText = '';
    const charPositions: number[] = [];
    node.forEach((child, offset) => {
      if (child.isText && child.text) {
        const base = pos + 1 + offset;
        for (let i = 0; i < child.text.length; i++) {
          blockText += child.text[i]!;
          charPositions.push(base + i);
        }
      }
    });
    if (blockText === '') return false;
    const hits = findMatchesInText(blockText, query, caseSensitive);
    for (const h of hits) {
      const from = charPositions[h.start];
      const toLast = charPositions[h.end - 1];
      if (from !== undefined && toLast !== undefined) {
        results.push({ from, to: toLast + 1 });
      }
    }
    return false;
  });
  return results;
}
