// Ctrl+F 悬浮搜索栏：高亮全部命中，支持上一个 / 下一个跳转与回车导航。
import { useEffect, useRef, useState } from 'react';
import { useSearch, useSearchState } from '@embedpdf/react/search';
import { useShellStore } from '@renderer/shell/store.ts';

export function SearchBar(): React.JSX.Element | null {
  const open = useShellStore((s) => s.searchOpen);
  const setSearchOpen = useShellStore((s) => s.setSearchOpen);
  const search = useSearch();
  const status = useSearchState((s) => s.status);
  const hitCount = useSearchState((s) => s.hitCount);
  const activeHitIndex = useSearchState((s) => s.activeHitIndex);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [open]);

  function closeAndClear(): void {
    search.clear();
    setText('');
    setSearchOpen(false);
  }

  async function runSearch(query: string): Promise<void> {
    const trimmed = query.trim();
    if (trimmed === '') {
      search.clear();
      return;
    }
    const res = await search.search({ text: trimmed });
    if (res.status === 'complete' && res.hitCount > 0) {
      search.goToHit(0);
    }
  }

  if (!open) return null;

  const counter =
    status === 'searching'
      ? `搜索中 (${hitCount})…`
      : text.trim() === ''
        ? ''
        : hitCount === 0
          ? '0 / 0'
          : `${activeHitIndex >= 0 ? activeHitIndex + 1 : 0} / ${hitCount}`;

  return (
    <div
      data-testid="search-bar"
      className="absolute top-3 right-5 z-30 flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs shadow-lg"
    >
      <input
        ref={inputRef}
        type="text"
        value={text}
        placeholder="在文档中查找…"
        aria-label="查找文字"
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          void runSearch(next);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            closeAndClear();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) search.previousHit();
            else search.nextHit();
          }
        }}
        className="w-48 rounded border border-zinc-200 px-2 py-1 text-xs text-zinc-800 outline-none focus:border-blue-500"
      />
      <span data-testid="search-counter" className="min-w-12 text-center text-[11px] text-zinc-500">
        {counter}
      </span>
      <button
        type="button"
        aria-label="上一个匹配"
        disabled={hitCount === 0}
        onClick={() => search.previousHit()}
        className="rounded px-1.5 py-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40"
        title="上一个（Shift+Enter）"
      >
        ▲
      </button>
      <button
        type="button"
        aria-label="下一个匹配"
        disabled={hitCount === 0}
        onClick={() => search.nextHit()}
        className="rounded px-1.5 py-1 text-zinc-600 hover:bg-zinc-100 disabled:opacity-40"
        title="下一个（Enter）"
      >
        ▼
      </button>
      <button
        type="button"
        aria-label="关闭搜索"
        onClick={closeAndClear}
        className="rounded px-1.5 py-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
      >
        ✕
      </button>
    </div>
  );
}
