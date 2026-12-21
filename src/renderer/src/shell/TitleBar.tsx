import { useEffect, useState, type CSSProperties } from 'react';
import { useShellStore } from './store.ts';

// -webkit-app-region 不在 React 的 CSSProperties 类型里，单独标一下
const DRAG = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as unknown as CSSProperties;

interface TitleBarProps {
  onSelectTab(id: string): void;
  onCloseTab(id: string): void;
  onNewSheet(): void;
  onNewWord(): void;
}

export function TitleBar({ onSelectTab, onCloseTab, onNewSheet, onNewWord }: TitleBarProps): React.JSX.Element {
  const [maximized, setMaximized] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const tabs = useShellStore((s) => s.tabs);
  const activeTabId = useShellStore((s) => s.activeTabId);
  const updaterStatus = useShellStore((s) => s.updaterStatus);
  const reorderTabs = useShellStore((s) => s.reorderTabs);
  const setAboutOpen = useShellStore((s) => s.setAboutOpen);

  useEffect(() => window.kaijuan.window.onState((s) => setMaximized(s.maximized)), []);

  const hasUpdateDot = updaterStatus.kind === 'downloaded' || updaterStatus.kind === 'available';

  return (
    <header className="flex h-9 shrink-0 items-end bg-zinc-200/90 pl-2 select-none" style={DRAG}>
      <div className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto pr-2" style={NO_DRAG}>
        {/* 固定首页标签 */}
        <button
          type="button"
          data-testid="tab-home"
          onClick={() => onSelectTab('home')}
          className={`flex h-8 shrink-0 items-center gap-1.5 rounded-t px-3 text-xs font-medium transition-colors ${
            activeTabId === 'home'
              ? 'bg-white text-blue-700 shadow-xs'
              : 'text-zinc-600 hover:bg-zinc-300/60 hover:text-zinc-900'
          }`}
        >
          <span aria-hidden="true">🏠</span>
          <span>首页</span>
        </button>

        {/* 文档标签：支持未保存圆点 •、拖拽排序、中键关闭与 × 关闭 */}
        {tabs.map((tab) => {
          const active = activeTabId === tab.id;
          return (
            <div
              key={tab.id}
              draggable
              data-testid={`tab-doc-${tab.id}`}
              data-kind={tab.kind}
              data-dirty={tab.dirty ? 'true' : 'false'}
              title={
                tab.untitled
                  ? `${tab.name}（未保存新建${tab.kind === 'word' ? '文字文档' : '表格'}）`
                  : tab.dirty
                    ? `${tab.path}（有未保存改动）`
                    : tab.path
              }
              onDragStart={(e) => {
                setDraggingId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', tab.id);
              }}
              onDragOver={(e) => {
                if (draggingId !== null && draggingId !== tab.id) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggingId !== null && draggingId !== tab.id) {
                  reorderTabs(draggingId, tab.id);
                }
                setDraggingId(null);
              }}
              onDragEnd={() => setDraggingId(null)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.id);
                }
              }}
              onClick={() => onSelectTab(tab.id)}
              className={`group flex h-8 max-w-56 min-w-28 shrink-0 cursor-pointer items-center gap-1.5 rounded-t px-2.5 text-xs transition-colors ${
                active
                  ? 'bg-white font-medium text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:bg-zinc-300/60 hover:text-zinc-900'
              } ${draggingId === tab.id ? 'opacity-50' : ''}`}
            >
              {tab.dirty ? (
                <span
                  data-testid="tab-dirty-dot"
                  className="shrink-0 text-sm leading-none font-bold text-blue-600"
                  title="有未保存改动"
                >
                  •
                </span>
              ) : (
                <span
                  className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                    tab.kind === 'sheets'
                      ? 'bg-emerald-600/85'
                      : tab.kind === 'word'
                        ? 'bg-blue-600/85'
                        : 'bg-red-500/80'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span className="truncate">{tab.name}</span>
              <button
                type="button"
                aria-label={`关闭 ${tab.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                className="ml-auto flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] text-zinc-500 opacity-70 hover:bg-zinc-200 hover:text-zinc-900 hover:opacity-100"
              >
                ✕
              </button>
            </div>
          );
        })}

        {/* 新建空白表格 / 空白文字快捷按钮 */}
        <button
          type="button"
          data-testid="tab-new-sheet"
          onClick={onNewSheet}
          title="新建空白表格 (Ctrl+N)"
          aria-label="新建空白表格"
          className="mb-1 ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-sm font-semibold text-zinc-600 transition-colors hover:bg-zinc-300/70 hover:text-emerald-700"
        >
          +
        </button>
        <button
          type="button"
          data-testid="tab-new-word"
          onClick={onNewWord}
          title="新建空白文字文档"
          aria-label="新建空白文档"
          className="mb-1 flex h-6 shrink-0 items-center justify-center rounded px-1.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100"
        >
          文+
        </button>
      </div>

      {/* 右侧：关于 + 自绘窗口按钮 */}
      <div className="flex h-full shrink-0 items-center" style={NO_DRAG}>
        <button
          type="button"
          aria-label="关于与更新"
          onClick={() => setAboutOpen(true)}
          className="relative flex h-9 items-center px-2.5 text-xs text-zinc-600 hover:bg-zinc-300/70 hover:text-zinc-900"
        >
          <span>关于</span>
          {hasUpdateDot && (
            <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-blue-600" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          aria-label="最小化"
          className="h-9 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.minimize()}
        >
          ─
        </button>
        <button
          type="button"
          aria-label={maximized ? '还原' : '最大化'}
          className="h-9 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.maximizeToggle()}
        >
          {maximized ? '❐' : '☐'}
        </button>
        <button
          type="button"
          aria-label="关闭"
          className="h-9 w-11 text-zinc-700 hover:bg-red-600 hover:text-white"
          onClick={() => window.kaijuan.window.close()}
        >
          ✕
        </button>
      </div>
    </header>
  );
}
