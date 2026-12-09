// OCR 文字识别弹窗（设计 §7.5）：
// - 逐页检查已有文字并默认跳过；无文字页按 300 DPI 渲染交给内置离线 PP-OCRv6 small 识别中英文；
// - 以 Tesseract 风格无字形隐形文字层写出（页面外观不变，可搜索、可复制）；
// - 绝不覆盖源文件（输出「原名_OCR.pdf」），独立任务进程可实时看进度并随时取消。
import { useEffect, useState } from 'react';
import { usePageList } from '@embedpdf/react/runtime';
import type { JobProgress, OcrOk } from '@shared/jobs.ts';
import { parsePageRange } from '@shared/page-range.ts';
import { useShellStore } from '@renderer/shell/store.ts';

function formatDeltaKb(before: number, after: number, pages: number): string {
  const deltaKb = Math.max(0, (after - before) / 1024);
  const perPage = pages > 0 ? deltaKb / pages : deltaKb;
  return `+${deltaKb.toFixed(1)} KB（约 ${perPage.toFixed(1)} KB/页）`;
}

export function OcrDialog({
  docPath,
  onOpenPath,
}: {
  docPath: string;
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.ocrOpen);
  const setOpen = useShellStore((s) => s.setOcrOpen);
  const pages = usePageList();

  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [pageRange, setPageRange] = useState('');
  const [skipPagesWithText, setSkipPagesWithText] = useState(true);
  const [outputPath, setOutputPath] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OcrOk | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(null);
    setProgress(null);
    let cancelled = false;
    void window.kaijuan.files.defaultDerivedPath(docPath, 'OCR').then((p) => {
      if (!cancelled) setOutputPath(p);
    });
    return () => {
      cancelled = true;
    };
  }, [docPath, open]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  if (!open) return null;

  const running = jobId !== null;

  async function pickOutput(): Promise<void> {
    const picked = await window.kaijuan.dialog.saveFile(outputPath || undefined, '选择 OCR 结果保存位置');
    if (picked !== undefined) setOutputPath(picked);
  }

  async function start(): Promise<void> {
    if (rangeMode === 'custom') {
      const parsed = parsePageRange(pageRange, pages.length);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
    }
    setError(null);
    setResult(null);
    const id = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 1, message: '正在启动离线 OCR 引擎…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'ocr',
        jobId: id,
        sourcePath: docPath,
        outputPath,
        pageRange: rangeMode === 'custom' ? pageRange.trim() : undefined,
        skipPagesWithText,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消 OCR 识别，未保留半成品文件。' : res.error);
      } else if (res.kind === 'ocr') {
        setResult(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setJobId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!running) setOpen(false);
      }}
    >
      <div
        data-testid="ocr-dialog"
        className="w-full max-w-lg rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">OCR 文字识别（离线中英文）</h2>
            <p className="text-xs text-zinc-500">
              内置 PP-OCRv6 small 模型完全离线运行，按原位置写入无字形隐形文字层（外观不变，可搜索可复制）
            </p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => setOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2.5">
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={rangeMode === 'all'}
                  disabled={running}
                  onChange={() => setRangeMode('all')}
                />
                <span>全部页面（共 {pages.length} 页）</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  checked={rangeMode === 'custom'}
                  disabled={running}
                  onChange={() => setRangeMode('custom')}
                />
                <span>指定页码</span>
              </label>
            </div>
            {rangeMode === 'custom' && (
              <input
                type="text"
                disabled={running}
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="例如：1-5, 8"
                className="w-full rounded border border-zinc-300 px-2 py-1 outline-none focus:border-blue-500"
              />
            )}
          </div>

          <label className="flex items-center gap-2 text-zinc-700">
            <input
              type="checkbox"
              data-testid="ocr-skip-existing"
              disabled={running}
              checked={skipPagesWithText}
              onChange={(e) => setSkipPagesWithText(e.target.checked)}
            />
            <span>自动跳过已有可搜索文字的页面（推荐）</span>
          </label>

          <div className="flex items-center gap-2">
            <span className="shrink-0 text-zinc-500">输出文件</span>
            <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
              {outputPath}
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => void pickOutput()}
              className="shrink-0 rounded border border-zinc-300 px-2.5 py-1.5 hover:bg-zinc-100 disabled:opacity-40"
            >
              更改…
            </button>
          </div>

          {running && progress !== null && (
            <div className="space-y-1.5 rounded-lg border border-blue-100 bg-blue-50/50 p-3">
              <div className="flex justify-between text-blue-800">
                <span>{progress.message}</span>
                <span>{progress.percent}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-blue-100">
                <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}

          {error !== null && <div className="text-red-600">{error}</div>}

          {result !== null && (
            <div
              data-testid="ocr-result-box"
              className={`space-y-2 rounded-lg border p-3 ${
                result.noWorkReason !== undefined
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {result.noWorkReason !== undefined ? (
                <div>{result.noWorkReason}（已跳过 {result.skippedPages} 页）</div>
              ) : (
                <>
                  <div className="font-medium">
                    识别完成：识别 {result.recognizedPages} 页、跳过已有文字 {result.skippedPages} 页、共识别{' '}
                    {result.totalChars} 字，体积增量 {formatDeltaKb(result.beforeBytes, result.afterBytes, result.recognizedPages)}。
                  </div>
                  {result.outputPath !== undefined && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const target = result.outputPath!;
                          setOpen(false);
                          onOpenPath(target);
                        }}
                        className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                      >
                        打开识别后的 PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => window.kaijuan.shell.openPath(result.outputPath!)}
                        className="rounded border border-emerald-300 bg-white px-3 py-1 text-emerald-800 hover:bg-emerald-100"
                      >
                        打开所在文件夹
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {running ? (
            <button
              type="button"
              onClick={() => void window.kaijuan.jobs.cancel(jobId)}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消识别
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
              >
                关闭
              </button>
              <button
                type="button"
                data-testid="btn-start-ocr"
                onClick={() => void start()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                开始离线识别
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
