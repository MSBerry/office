import type { CsvEncoding, SheetSourceFormat } from '@shared/sheets.ts';
import type { WordSourceFormat, WordTextEncoding } from '@shared/word.ts';

export type TabKind = 'pdf' | 'sheets' | 'word';

// 标签栏的纯逻辑：Windows 路径去重键、拖拽重排、关标签后落点、内存温和提示判定。
export interface TabItem {
  id: string;
  kind: TabKind;
  path: string;
  name: string;
  url: string;
  token: string;
  sizeBytes: number;
  mtimeMs?: number;
  hasSignature?: boolean;
  /** 新建尚未保存过磁盘路径的文档（首次 Ctrl+S 自动走另存为）。 */
  untitled?: boolean;
  /** 表格源格式（xlsx / csv / tsv）。 */
  sourceFormat?: SheetSourceFormat;
  /** CSV 原编码，用于 Ctrl+S 原样写回不乱码。 */
  csvEncoding?: CsvEncoding;
  /** 文字文档源格式（docx / md / txt）。 */
  wordFormat?: WordSourceFormat;
  /** TXT / MD 原编码，用于 Ctrl+S 原样写回不乱码。 */
  textEncoding?: WordTextEncoding;
  /** 打开 .xlsx / .docx 时探测到的未支持原生对象，用于提示与覆盖前防误删保护。 */
  unsupportedFeatures?: string[];
  /** 是否存在未保存改动（显示标签圆点 •，关标签/退出时拦住提示）。 */
  dirty?: boolean;
  /** 自上次保存后是否动过页面结构（删除/插入/重排/旋转），决定重写保存与签名失效提示。 */
  structuralDirty?: boolean;
  /** 历史步数游标，用来在撤销回原状时自动清掉脏标。 */
  editDepth?: number;
  savedDepth?: number;
  /** 若是从崩溃恢复副本打开的，记录副本 docId，保存或放弃时删除对应恢复文件。 */
  recoveryDocId?: string;
}

export const LARGE_FILE_BYTES = 100 * 1024 * 1024;
export const TAB_HINT_COUNT = 8;
export const LARGE_FILE_HINT_COUNT = 4;

export function normalizePathKey(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase();
}

export function reorderTabs(tabs: readonly TabItem[], fromId: string, toId: string): TabItem[] {
  if (fromId === toId) return [...tabs];
  const fromIdx = tabs.findIndex((t) => t.id === fromId);
  const toIdx = tabs.findIndex((t) => t.id === toId);
  if (fromIdx === -1 || toIdx === -1) return [...tabs];
  const next = [...tabs];
  const [moved] = next.splice(fromIdx, 1);
  if (moved === undefined) return [...tabs];
  next.splice(toIdx, 0, moved);
  return next;
}

/** 关闭一个标签后应该激活谁：关当前标签时优先切到右侧邻居，否则左侧邻居，都没有就回首页。 */
export function nextActiveAfterClose(
  tabs: readonly TabItem[],
  closedId: string,
  currentActiveId: string,
): string {
  if (currentActiveId !== closedId) return currentActiveId;
  const idx = tabs.findIndex((t) => t.id === closedId);
  if (idx === -1) return 'home';
  const right = tabs[idx + 1];
  if (right !== undefined) return right.id;
  const left = tabs[idx - 1];
  if (left !== undefined) return left.id;
  return 'home';
}

/** M1b 多文档内存 spike（docs/pdf/M1B_MEMORY_SPIKE.md）定下的温和提示规则。 */
export function memoryNoticeForTabs(tabs: readonly TabItem[]): string | null {
  const largeCount = tabs.filter((t) => t.sizeBytes >= LARGE_FILE_BYTES).length;
  if (largeCount >= LARGE_FILE_HINT_COUNT) {
    return `已同时打开 ${largeCount} 份大文件（≥100 MB），内存占用较高，建议关闭暂不查看的标签。`;
  }
  if (tabs.length >= TAB_HINT_COUNT) {
    return `已打开 ${tabs.length} 份文档，如需释放内存可关闭暂不查看的标签。`;
  }
  return null;
}
