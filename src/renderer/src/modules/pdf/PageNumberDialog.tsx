// 页码弹窗（设计 §7.3）：支持六方位、格式模板（如「第 1 页 共 12 页」）、起始页码、字号与页码范围，
// 使用内置思源黑体单一共享子集写入页面内容流。
import { useEffect, useState } from 'react';
import { useDocuments, usePageList } from '@embedpdf/react/runtime';
import { parsePageRange } from '@shared/page-range.ts';
import { formatPageNumber, type PageNumberPosition } from '@shared/watermark-layout.ts';
import { useShellStore } from '@renderer/shell/store.ts';

const TEMPLATE_PRESETS = [
  '第 {n} 页 共 {total} 页',
  '第 {n} 页',
  '{n} / {total}',
  '- {n} -',
  '{n}',
];

const POSITIONS: { id: PageNumberPosition; label: string }[] = [
  { id: 'top-left', label: '左上' },
  { id: 'top-center', label: '中上' },
  { id: 'top-right', label: '右上' },
  { id: 'bottom-left', label: '左下' },
  { id: 'bottom-center', label: '中下' },
  { id: 'bottom-right', label: '右下' },
];

export function PageNumberDialog({
  docId,
  onReplaceDocumentBytes,
}: {
  docId: string;
  onReplaceDocumentBytes(bytes: Uint8Array, options?: { structural?: boolean }): Promise<void>;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.pageNumberOpen);
  const setOpen = useShellStore((s) => s.setPageNumberOpen);
  const setToastSuccess = useShellStore((s) => s.setToastSuccess);

  const documents = useDocuments();
  const pages = usePageList();

  const [template, setTemplate] = useState(TEMPLATE_PRESETS[0]!);
  const [position, setPosition] = useState<PageNumberPosition>('bottom-center');
  const [startNumber, setStartNumber] = useState(1);
  const [fontSize, setFontSize] = useState(10);
  const [color, setColor] = useState('#374151');
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [pageRange, setPageRange] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  if (!open) return null;

  const previewFirst = formatPageNumber(template, startNumber, startNumber + Math.max(0, pages.length - 1));
  const previewLast = formatPageNumber(
    template,
    startNumber + Math.max(0, pages.length - 1),
    startNumber + Math.max(0, pages.length - 1),
  );

  async function apply(): Promise<void> {
    if (rangeMode === 'custom') {
      const parsed = parsePageRange(pageRange, pages.length);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const srcBytes = await documents.download(docId, { mode: 'rewrite' });
      const outBytes = await window.kaijuan.pdf.applyPageNumbers(srcBytes, {
        template,
        position,
        startNumber,
        fontSize,
        color,
        pageRange: rangeMode === 'custom' ? pageRange.trim() : undefined,
      });
      await onReplaceDocumentBytes(outBytes, { structural: true });
      setOpen(false);
      setToastSuccess('页码已写入页面内容，请按 Ctrl+S 保存文档。');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!busy) setOpen(false);
      }}
    >
      <div
        data-testid="page-number-dialog"
        className="w-full max-w-lg rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">添加页码</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* 位置选择（六宫格） */}
          <div className="space-y-1.5">
            <span className="block text-zinc-600">页码位置</span>
            <div className="grid grid-cols-3 gap-1.5">
              {POSITIONS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPosition(p.id)}
                  className={`rounded border py-1.5 font-medium transition-colors ${
                    position === p.id
                      ? 'border-blue-500 bg-blue-50 text-blue-700'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 格式预设与自定义 */}
          <div className="space-y-1.5">
            <span className="block text-zinc-600">格式模板（`{`{n}`}` 为当前页码，`{`{total}`}` 为总页数）</span>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTemplate(preset)}
                  className={`rounded border px-2 py-1 ${
                    template === preset
                      ? 'border-blue-500 bg-blue-50 text-blue-700'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  {formatPageNumber(preset, 1, Math.max(1, pages.length))}
                </button>
              ))}
            </div>
            <input
              type="text"
              data-testid="page-number-template"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              className="w-full rounded border border-zinc-300 px-2.5 py-1.5 outline-none focus:border-blue-500"
            />
          </div>

          {/* 起始数字、字号、颜色 */}
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5">
              <span className="text-zinc-600">起始数字</span>
              <input
                type="number"
                min={1}
                value={startNumber}
                onChange={(e) => setStartNumber(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 rounded border border-zinc-300 px-2 py-1 text-center outline-none focus:border-blue-500"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-zinc-600">字号</span>
              <input
                type="number"
                min={7}
                max={36}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value) || 10)}
                className="w-14 rounded border border-zinc-300 px-2 py-1 text-center outline-none focus:border-blue-500"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-zinc-600">颜色</span>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-6 w-7 cursor-pointer rounded border border-zinc-300"
              />
            </label>
          </div>

          {/* 页码范围 */}
          <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2.5">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={rangeMode === 'all'} onChange={() => setRangeMode('all')} />
                <span>全部页面（共 {pages.length} 页）</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={rangeMode === 'custom'} onChange={() => setRangeMode('custom')} />
                <span>指定页码</span>
              </label>
            </div>
            {rangeMode === 'custom' && (
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="例如：2-10"
                className="w-full rounded border border-zinc-300 px-2 py-1 outline-none focus:border-blue-500"
              />
            )}
          </div>

          {/* 实时文案预览 */}
          <div className="rounded bg-zinc-50 px-3 py-2 text-zinc-600">
            预览：首页显示「<strong className="text-zinc-900">{previewFirst}</strong>」，末页显示「
            <strong className="text-zinc-900">{previewLast}</strong>」。
          </div>

          {error !== null && <div className="text-xs text-red-600">{error}</div>}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpen(false)}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="btn-apply-page-numbers"
            disabled={busy}
            onClick={() => void apply()}
            className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            {busy ? '正在写入页码…' : '应用到当前文档'}
          </button>
        </div>
      </div>
    </div>
  );
}
