// 自写虚拟化缩略图面板（spec §3：EmbedPDF 3.6.0 无 thumbnail 子路径，用 PageView + RenderLayer thumbnail 自写）。
// 对 520 页大文件只挂载视口内及上下缓冲的若干页，避免一次性创建几百个 canvas。
import { useEffect, useRef, useState } from 'react';
import { PageView } from '@embedpdf/react/page-view';
import { RenderLayer } from '@embedpdf/react/render';
import { usePageList } from '@embedpdf/react/runtime';
import { useStage, useStageState } from '@embedpdf/react/stage';

const ITEM_HEIGHT = 216;
const THUMB_WIDTH = 136;
const OVERSCAN = 4;

export function ThumbnailsPanel(): React.JSX.Element {
  const pages = usePageList();
  const stage = useStage();
  const currentPageIndex = useStageState((s) => s.currentPageIndex);
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);

  useEffect(() => {
    const el = containerRef.current;
    if (el === null) return;
    setViewHeight(el.clientHeight || 600);
    const ro = new ResizeObserver(() => setViewHeight(el.clientHeight || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 主视图翻页时，若当前页缩略图滚出视口外，平滑跟进到视口内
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
    visibleItems.push(
      <button
        key={page.index}
        type="button"
        onClick={() => stage.goToPage(i, { behavior: 'instant' })}
        style={{ top: i * ITEM_HEIGHT, height: ITEM_HEIGHT }}
        className="absolute right-0 left-0 flex flex-col items-center justify-center gap-1.5 px-3 py-2 text-center"
      >
        <div
          className={`flex max-h-44 items-center justify-center overflow-hidden rounded border bg-white shadow-2xs transition-colors ${
            active ? 'border-2 border-blue-600 ring-2 ring-blue-100' : 'border-zinc-200 hover:border-zinc-400'
          }`}
        >
          <PageView page={page.ref} width={THUMB_WIDTH}>
            <RenderLayer thumbnail />
          </PageView>
        </div>
        <span className={`text-[11px] ${active ? 'font-semibold text-blue-700' : 'text-zinc-500'}`}>
          {page.label || i + 1}
        </span>
      </button>,
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="thumbnails-panel"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="relative h-full overflow-y-auto bg-zinc-50"
    >
      <div className="relative w-full" style={{ height: totalHeight }}>
        {visibleItems}
      </div>
    </div>
  );
}
