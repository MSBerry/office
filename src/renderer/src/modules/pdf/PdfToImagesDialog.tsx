// PDF 转图片弹窗（设计 §7.4）：PNG / JPG、72 / 150 / 300 DPI、页码范围；
// 在独立任务进程运行，可实时看进度与取消（取消时清理半成品），输出到文件夹，绝不覆盖源文件。
import { useEffect, useState } from 'react';
import { usePageList } from '@embedpdf/react/runtime';
import type { JobProgress } from '@shared/jobs.ts';
import { parsePageRange } from '@shared/page-range.ts';
import { useShellStore } from '@renderer/shell/store.ts';

function dirOf(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return idx > 0 ? filePath.slice(0, idx) : filePath;
}

export function PdfToImagesDialog({ docPath }: { docPath: string }): React.JSX.Element | null {
  const open = useShellStore((s) => s.pdfToImagesOpen);
  const setOpen = useShellStore((s) => s.setPdfToImagesOpen);
  const pages = usePageList();

  const [format, setFormat] = useState<'png' | 'jpeg'>('png');
  const [dpi, setDpi] = useState<72 | 150 | 300>(150);
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [pageRange, setPageRange] = useState('');
  const [outputDir, setOutputDir] = useState(() => dirOf(docPath));
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outputPaths, setOutputPaths] = useState<string[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setOutputDir(dirOf(docPath));
    setError(null);
    setOutputPaths(null);
    setProgress(null);
  }, [docPath, open]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  if (!open) return null;

  const running = jobId !== null;

  async function pickDir(): Promise<void> {
    const picked = await window.kaijuan.dialog.openDirectory(outputDir, '选择图片输出文件夹');
    if (picked !== undefined) setOutputDir(picked);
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
    setOutputPaths(null);
    const id = `p2i-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 0, message: '正在准备渲染…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'pdf-to-images',
        jobId: id,
        sourcePath: docPath,
        outputDir,
        format,
        dpi,
        pageRange: rangeMode === 'custom' ? pageRange.trim() : undefined,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消转换，未保留半成品文件。' : res.error);
      } else if (res.kind === 'pdf-to-images') {
        setOutputPaths(res.outputPaths);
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
        data-testid="pdf-to-images-dialog"
        className="w-full max-w-lg rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">PDF 转图片</h2>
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
          <div className="flex items-center gap-4">
            <span className="w-16 text-zinc-500">图片格式</span>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={format === 'png'} disabled={running} onChange={() => setFormat('png')} />
              <span>PNG（无损清晰）</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={format === 'jpeg'} disabled={running} onChange={() => setFormat('jpeg')} />
              <span>JPG（体积较小）</span>
            </label>
          </div>

          <div className="flex items-center gap-4">
            <span className="w-16 text-zinc-500">清晰度</span>
            {([72, 150, 300] as const).map((d) => (
              <label key={d} className="flex items-center gap-1.5">
                <input type="radio" checked={dpi === d} disabled={running} onChange={() => setDpi(d)} />
                <span>{d} DPI</span>
              </label>
            ))}
          </div>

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
                placeholder="例如：1-3, 5"
                className="w-full rounded border border-zinc-300 px-2 py-1 outline-none focus:border-blue-500"
              />
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="shrink-0 text-zinc-500">输出文件夹</span>
            <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
              {outputDir}
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => void pickDir()}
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

          {outputPaths !== null && (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
              <div className="font-medium">转换完成，共导出 {outputPaths.length} 张图片（形如 原名_001.{format === 'jpeg' ? 'jpg' : 'png'}）。</div>
              {outputPaths[0] !== undefined && (
                <button
                  type="button"
                  onClick={() => window.kaijuan.shell.openPath(outputPaths[0]!)}
                  className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                >
                  打开所在文件夹
                </button>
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
              取消转换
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
                data-testid="btn-start-pdf-to-images"
                onClick={() => void start()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                开始导出图片
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
