// 自写打印对话框（设计 §7.1）：PDFium 按选定 DPI 逐页渲染 PNG，再经主进程隐藏窗口调系统打印框。
import { useRef, useState } from 'react';
import { useRender } from '@embedpdf/react/render';
import { useDocument, usePageList } from '@embedpdf/react/runtime';
import { parsePageRange } from '@shared/page-range.ts';
import type { PrintPageImage } from '@shared/ipc.ts';
import { useShellStore } from '@renderer/shell/store.ts';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取打印图像失败'));
    reader.readAsDataURL(blob);
  });
}

export function PrintDialog(): React.JSX.Element | null {
  const open = useShellStore((s) => s.printOpen);
  const setPrintOpen = useShellStore((s) => s.setPrintOpen);
  const doc = useDocument();
  const pages = usePageList();
  const render = useRender();

  const [rangeText, setRangeText] = useState('');
  const [dpi, setDpi] = useState<150 | 300>(150);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  if (!open) return null;

  function close(): void {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setProgress('');
    setError(null);
    setPrintOpen(false);
  }

  async function startPrint(): Promise<void> {
    const parsed = parsePageRange(rangeText, pages.length);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;

    try {
      const rendered: PrintPageImage[] = [];
      const scale = dpi / 72;
      for (let i = 0; i < parsed.pages.length; i++) {
        if (ac.signal.aborted) return;
        const pageNum = parsed.pages[i]!;
        const info = pages[pageNum - 1];
        if (info === undefined) continue;
        setProgress(`正在用 PDFium 渲染第 ${i + 1} / ${parsed.pages.length} 页（${dpi} DPI）…`);
        const img = await render.renderPage(info.ref, {
          scale,
          format: 'png',
          signal: ac.signal,
        });
        const blob = await img.blob();
        const dataUrl = await blobToDataUrl(blob);
        rendered.push({
          dataUrl,
          widthPt: info.size.width,
          heightPt: info.size.height,
        });
      }
      if (ac.signal.aborted) return;
      setProgress('正在打开系统打印对话框…');
      const res = await window.kaijuan.print.images({
        title: doc.name ?? '开卷办公文档',
        pages: rendered,
      });
      if (!res.ok && !res.cancelled) {
        setError(res.error ?? '打印失败');
        setBusy(false);
        return;
      }
      close();
    } catch (err) {
      if (ac.signal.aborted) return;
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!busy) close();
      }}
    >
      <div
        role="dialog"
        aria-label="打印 PDF"
        className="w-full max-w-md rounded-xl border border-zinc-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-zinc-900">打印文档</h2>
          <button
            type="button"
            aria-label="关闭打印弹窗"
            onClick={close}
            className="rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-sm text-zinc-700">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-zinc-600" htmlFor="print-range">
              页码范围（留空打印全部共 {pages.length} 页，例：1-3, 5）
            </label>
            <input
              id="print-range"
              type="text"
              disabled={busy}
              value={rangeText}
              onChange={(e) => setRangeText(e.target.value)}
              placeholder={`1-${pages.length}`}
              className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500 disabled:bg-zinc-100"
            />
          </div>

          <div className="space-y-1">
            <div className="text-xs font-medium text-zinc-600">渲染清晰度（与屏幕同一 PDFium 引擎渲染）</div>
            <div className="flex gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="print-dpi"
                  checked={dpi === 150}
                  disabled={busy}
                  onChange={() => setDpi(150)}
                />
                <span>标准 150 DPI（快，适合常规办公）</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="print-dpi"
                  checked={dpi === 300}
                  disabled={busy}
                  onChange={() => setDpi(300)}
                />
                <span>高清 300 DPI</span>
              </label>
            </div>
          </div>

          {progress !== '' && <div className="text-xs text-blue-600">{progress}</div>}
          {error !== null && <div className="text-xs text-red-600">{error}</div>}
        </div>

        <div className="flex justify-end gap-2 border-t border-zinc-100 px-5 py-3">
          <button
            type="button"
            onClick={close}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
          >
            {busy ? '取消渲染' : '取消'}
          </button>
          <button
            type="button"
            disabled={busy || pages.length === 0}
            onClick={() => void startPrint()}
            className="rounded bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? '正在准备…' : '下一步：选择打印机'}
          </button>
        </div>
      </div>
    </div>
  );
}
