// 目录（PDF 自带书签）面板。按需调用 ensureLoaded() 加载书签树并支持展开与点击跳转。
import { useEffect } from 'react';
import { useOutline, useOutlineState } from '@embedpdf/react/outline';

export function OutlinePanel(): React.JSX.Element {
  const outline = useOutline();
  const status = useOutlineState((s) => s.status);
  const rows = useOutlineState((s) => s.rows);
  const currentItem = useOutlineState((s) => s.current);

  useEffect(() => {
    void outline.ensureLoaded().catch(() => {
      // 某些无目录或受限文档的状态由 outlineState.status 反映
    });
  }, [outline]);

  if (status === 'loading' || status === 'idle') {
    return <div className="p-4 text-center text-xs text-zinc-400">正在读取目录…</div>;
  }

  if (rows.length === 0) {
    return <div className="p-4 text-center text-xs text-zinc-400">这份文档没有目录（书签）</div>;
  }

  return (
    <div data-testid="outline-panel" className="h-full overflow-y-auto bg-zinc-50 py-2 text-xs">
      {rows.map((row, idx) => {
        const active = currentItem === row.item.ref;
        return (
          <div
            key={`${idx}-${row.item.title}`}
            style={{ paddingLeft: 8 + row.depth * 14 }}
            className={`flex items-center gap-1 pr-2 ${
              active ? 'bg-blue-50 font-medium text-blue-700' : 'text-zinc-700 hover:bg-zinc-200/60'
            }`}
          >
            {row.hasChildren ? (
              <button
                type="button"
                aria-label={row.expanded ? '折叠子目录' : '展开子目录'}
                onClick={() => outline.toggle(row.item.ref)}
                className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-[10px] text-zinc-500 hover:bg-zinc-200"
              >
                {row.expanded ? '▾' : '▸'}
              </button>
            ) : (
              <span className="inline-block w-5 shrink-0" />
            )}
            <button
              type="button"
              onClick={() => outline.activate(row.item.ref)}
              title={row.item.title}
              className="flex-1 truncate py-1.5 text-left"
            >
              {row.item.title}
            </button>
          </div>
        );
      })}
    </div>
  );
}
