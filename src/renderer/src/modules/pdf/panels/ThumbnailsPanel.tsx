// 虚拟化缩略图面板（M1b 虚拟化 + M2 多选 Ctrl/Shift、拖拽排序、右键页面操作菜单）。
// 对 520 页大文件只挂载视口内及上下缓冲的若干页，避免一次性创建几百个画布。
import { useEffect, useRef, useState } from 'react';
import type { PageRef } from '@embedpdf/core';
import { usePageEdit, usePageEditState } from '@embedpdf/react/page-edit';
import { PageView } from '@embedpdf/react/page-view';
import { RenderLayer } from '@embedpdf/react/render';
import { usePageList } from '@embedpdf/react/runtime';
import { useStage, useStageState } from '@embedpdf/react/stage';
import { samePageRef, usePageActions } from '../usePageActions.ts';

const ITEM_HEIGHT = 216;
const THUMB_WIDTH = 136;
const OVERSCAN = 4;

interface ContextMenuState {
  x: number;
  y: number;
  pageRef: PageRef;
  pageIndex: number;
  targets: PageRef[];
}

export function ThumbnailsPanel(): React.JSX.Element {
  const pages = usePageList();
  const stage = useStage();
  const currentPageIndex = useStageState((s) => s.currentPageIndex);
  const pageEdit = usePageEdit();
  const selected = usePageEditState((s) => s.selected);
  const actions = usePageActions();

  const containerRef = useRef<HTMLDivElement>(null);
  const anchorIndexRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);
  const [draggingRefs, setDraggingRefs] = useState<PageRef[] | null>(null);
  const [dropTarget, setDropTarget] = useState<{ index: number; side: 'before' | 'after' } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    setViewHeight(el.clientHeight || 600);
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 主视图翻页时，若当前页缩略图滚出视口外，跟进到视口内
  useEffect(() => {
    const el = containerRef.current;
    if (el === null || pages.length === 0) return;
    const itemTop = currentPageIndex * ITEM_HEIGHT;
    const itemBottom = itemTop + ITEM_HEIGHT;
    if (itemTop < el.scrollTop) {
      el.scrollTop = itemTop;
    } else if (itemBottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = itemBottom - el.clientHeight;
    }
  }, [currentPageIndex, pages.length]);

  // 点击任意处或按 Esc 关闭右键菜单
  useEffect(() => {
    if (contextMenu === null) return;
    const close = (): void => setContextMenu(null);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const isSelected = (ref: PageRef): boolean => selected.some((s) => samePageRef(s, ref));

  function handleItemClick(e: React.MouseEvent, idx: number, ref: PageRef): void {
    setContextMenu(null);
    if (e.shiftKey && anchorIndexRef.current !== null) {
      const from = Math.min(anchorIndexRef.current, idx);
      const to = Math.max(anchorIndexRef.current, idx);
      const rangeRefs = pages.slice(from, to + 1).map((p) => p.ref);
      pageEdit.select(rangeRefs);
      stage.goToPage(idx, { behavior: 'instant' });
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      anchorIndexRef.current = idx;
      if (isSelected(ref)) {
        pageEdit.select(selected.filter((s) => !samePageRef(s, ref)));
      } else {
        pageEdit.select([...selected, ref]);
      }
      stage.goToPage(idx, { behavior: 'instant' });
      return;
    }
    anchorIndexRef.current = idx;
    pageEdit.select([ref]);
    stage.goToPage(idx, { behavior: 'instant' });
  }

  function handleContextMenu(e: React.MouseEvent, idx: number, ref: PageRef): void {
    e.preventDefault();
    const targets = isSelected(ref) && selected.length > 0 ? [...selected] : [ref];
    if (!isSelected(ref)) {
      anchorIndexRef.current = idx;
      pageEdit.select([ref]);
    }
    // 防止右键菜单超出窗口底部
    const menuHeight = 220;
    const menuWidth = 180;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), pageRef: ref, pageIndex: idx, targets });
  }

  const totalHeight = pages.length * ITEM_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(pages.length - 1, Math.ceil((scrollTop + viewHeight) / ITEM_HEIGHT) + OVERSCAN);

  if (pages.length === 0) {
    return <div className="p-4 text-center text-xs text-zinc-400">正在加载页面…</div>;
  }

  const visibleItems: React.JSX.Element[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const page = pages[i];
    if (page === undefined) continue;
    const active = i === currentPageIndex;
    const sel = isSelected(page.ref);
    const showDropBefore = dropTarget?.index === i && dropTarget.side === 'before';
    const showDropAfter = dropTarget?.index === i && dropTarget.side === 'after';

    visibleItems.push(
      <div
        key={page.ref.objectNumber}
        role="button"
        tabIndex={0}
        draggable={actions.canEdit}
        data-testid={`thumb-page-${i + 1}`}
        data-selected={sel ? 'true' : 'false'}
        onClick={(e) => handleItemClick(e, i, page.ref)}
        onContextMenu={(e) => handleContextMenu(e, i, page.ref)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            stage.goToPage(i, { behavior: 'instant' });
          }
        }}
        onDragStart={(e) => {
          if (!actions.canEdit) {
            e.preventDefault();
            return;
          }
          // 若当前拖拽页已在多选集合里，按文档展示顺序带走全部选中页
          const moving = isSelected(page.ref)
            ? pages.filter((p) => selected.some((s) => samePageRef(s, p.ref))).map((p) => p.ref)
            : [page.ref];
          setDraggingRefs(moving);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-kaijuan-pages', String(moving.length));
        }}
        onDragOver={(e) => {
          if (draggingRefs === null) return;
          if (draggingRefs.some((r) => samePageRef(r, page.ref))) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = e.currentTarget.getBoundingClientRect();
          const side: 'before' | 'after' = e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
          setDropTarget({ index: i, side });
        }}
        onDrop={(e) => {
          e.preventDefault();
          const moving = draggingRefs;
          const target = dropTarget;
          setDraggingRefs(null);
          setDropTarget(null);
          if (moving === null || target === null) return;
          if (moving.some((r) => samePageRef(r, page.ref))) return;
          const pos = target.side === 'before' ? { before: page.ref } : { after: page.ref };
          void actions.reorder(moving, pos);
        }}
        onDragEnd={() => {
          setDraggingRefs(null);
          setDropTarget(null);
        }}
        style={{ top: i * ITEM_HEIGHT, height: ITEM_HEIGHT }}
        className="absolute right-0 left-0 flex cursor-pointer flex-col items-center justify-center gap-1.5 px-3 py-2 text-center select-none"
      >
        {showDropBefore && (
          <div className="pointer-events-none absolute top-0.5 right-3 left-3 h-0.5 rounded bg-blue-600" />
        )}
        <div
          className={`relative flex max-h-44 items-center justify-center overflow-hidden rounded border bg-white shadow-2xs transition-colors ${
            sel
              ? 'border-2 border-blue-600 ring-2 ring-blue-200'
              : active
                ? 'border-2 border-blue-400'
                : 'border-zinc-200 hover:border-zinc-400'
          }`}
        >
          <PageView page={page.ref} width={THUMB_WIDTH}>
            <RenderLayer thumbnail />
          </PageView>
          {sel && selected.length > 1 && (
            <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold text-white">
              ✓
            </span>
          )}
        </div>
        <span className={`text-[11px] ${sel || active ? 'font-semibold text-blue-700' : 'text-zinc-500'}`}>
          {page.label || i + 1}
        </span>
        {showDropAfter && (
          <div className="pointer-events-none absolute right-3 bottom-0.5 left-3 h-0.5 rounded bg-blue-600" />
        )}
      </div>,
    );
  }

  return (
    <div className="relative flex h-full flex-col bg-zinc-50">
      {selected.length > 1 && (
        <div className="flex shrink-0 items-center justify-between border-b border-blue-100 bg-blue-50/70 px-2.5 py-1 text-[11px] text-blue-700">
          <span>已选 {selected.length} 页</span>
          <button
            type="button"
            onClick={() => pageEdit.select([])}
            className="rounded px-1.5 py-0.5 hover:bg-blue-100"
          >
            取消选择
          </button>
        </div>
      )}
      <div
        ref={containerRef}
        data-testid="thumbnails-panel"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="relative min-h-0 flex-1 overflow-y-auto"
      >
        <div className="relative w-full" style={{ height: totalHeight }}>
          {visibleItems}
        </div>
      </div>

      {/* 缩略图右键菜单 */}
      {contextMenu !== null && (
        <div
          role="menu"
          data-testid="thumb-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-44 rounded-lg border border-zinc-200 bg-white py-1 text-xs text-zinc-700 shadow-lg"
        >
          <div className="border-b border-zinc-100 px-3 py-1 text-[10px] text-zinc-400">
            {contextMenu.targets.length > 1
              ? `已选中 ${contextMenu.targets.length} 页`
              : `第 ${contextMenu.pageIndex + 1} 页`}
          </div>
          <button
            type="button"
            disabled={!actions.canEdit}
            onClick={() => {
              const t = contextMenu.targets;
              setContextMenu(null);
              void actions.rotate(90, t);
            }}
            className="flex w-full items-center px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40"
          >
            顺时针旋转 90°
          </button>
          <button
            type="button"
            disabled={!actions.canEdit}
            onClick={() => {
              const t = contextMenu.targets;
              setContextMenu(null);
              void actions.rotate(-90, t);
            }}
            className="flex w-full items-center px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40"
          >
            逆时针旋转 90°
          </button>
          <div className="my-1 border-t border-zinc-100" />
          <button
            type="button"
            disabled={!actions.canEdit}
            onClick={() => {
              const ref = contextMenu.pageRef;
              setContextMenu(null);
              void actions.insertBlank({ after: ref });
            }}
            className="flex w-full items-center px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40"
          >
            在此页后插入空白页
          </button>
          <button
            type="button"
            disabled={!actions.canEdit}
            onClick={() => {
              const ref = contextMenu.pageRef;
              setContextMenu(null);
              void actions.insertFromFile({ after: ref });
            }}
            className="flex w-full items-center px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40"
          >
            从此页后插入其他 PDF…
          </button>
          <div className="my-1 border-t border-zinc-100" />
          <button
            type="button"
            disabled={!actions.canExtract}
            onClick={() => {
              const t = contextMenu.targets;
              setContextMenu(null);
              void actions.extractPages(t);
            }}
            className="flex w-full items-center px-3 py-1.5 text-left hover:bg-zinc-100 disabled:opacity-40"
          >
            提取为新文件…
          </button>
          <button
            type="button"
            disabled={!actions.canEdit || contextMenu.targets.length >= pages.length}
            onClick={() => {
              const t = contextMenu.targets;
              setContextMenu(null);
              void actions.deletePages(t);
            }}
            className="flex w-full items-center px-3 py-1.5 text-left text-red-600 hover:bg-red-50 disabled:opacity-40"
          >
            删除{contextMenu.targets.length > 1 ? `这 ${contextMenu.targets.length} 页` : '此页'}
          </button>
        </div>
      )}
    </div>
  );
}
