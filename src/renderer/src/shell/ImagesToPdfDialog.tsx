// 图片转 PDF 弹窗（设计 §5、§7.4）：
// - 支持多选 JPG / PNG / WebP / TIFF 并拖拽排序；界面明确标明不支持 HEIC；
// - 可选 A4 / Letter / 与图片同大、可设边距，横竖方向按每张图自动判断；
// - 任务进程执行，可取消并清理半成品，绝不覆盖源文件。
import { useEffect, useState } from 'react';
import type { ImagePdfPageSize, JobProgress } from '@shared/jobs.ts';
import { useShellStore } from './store.ts';

interface ImageRow {
  id: string;
  path: string;
  name: string;
}

function fileNameOf(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] ?? p;
}

export function ImagesToPdfDialog({
  onOpenPath,
}: {
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.imagesToPdfOpen);
  const setOpen = useShellStore((s) => s.setImagesToPdfOpen);

  const [rows, setRows] = useState<ImageRow[]>([]);
  const [pageSize, setPageSize] = useState<ImagePdfPageSize>('a4');
  const [marginMm, setMarginMm] = useState(10);
  const [outputPath, setOutputPath] = useState('');
  const [customOutput, setCustomOutput] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneResult, setDoneResult] = useState<{ outputPath: string; pageCount: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDoneResult(null);
    setProgress(null);
  }, [open]);

  const firstPath = rows[0]?.path;
  useEffect(() => {
    if (customOutput || firstPath === undefined) {
      if (firstPath === undefined && !customOutput) setOutputPath('');
      return;
    }
    let cancelled = false;
    void window.kaijuan.files.defaultDerivedPath(firstPath, '转PDF').then((derived) => {
      if (!cancelled) setOutputPath(derived);
    });
    return () => {
      cancelled = true;
    };
  }, [customOutput, firstPath]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  if (!open) return null;

  const running = jobId !== null;

  async function addImages(): Promise<void> {
    const picked = await window.kaijuan.dialog.openImages('选择要合并为 PDF 的图片（不支持 HEIC）');
    if (picked.length === 0) return;
    setDoneResult(null);
    setError(null);
    setRows((prev) => [
      ...prev,
      ...picked.map((p, i) => ({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        path: p,
        name: fileNameOf(p),
      })),
    ]);
  }

  function moveRow(fromIdx: number, toIdx: number): void {
    if (toIdx < 0 || toIdx >= rows.length || fromIdx === toIdx) return;
    setRows((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      if (moved === undefined) return prev;
      next.splice(toIdx, 0, moved);
      return next;
    });
  }

  async function pickOutput(): Promise<void> {
    const picked = await window.kaijuan.dialog.saveFile(outputPath || undefined, '选择输出 PDF 位置');
    if (picked !== undefined) {
      setCustomOutput(true);
      setOutputPath(picked);
    }
  }

  async function start(): Promise<void> {
    if (rows.length === 0) {
      setError('请先添加至少一张图片');
      return;
    }
    if (outputPath.trim() === '') {
      setError('请选择输出文件路径');
      return;
    }
    setError(null);
    setDoneResult(null);
    const id = `i2p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 0, message: '正在合成 PDF…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'images-to-pdf',
        jobId: id,
        imagePaths: rows.map((r) => r.path),
        outputPath,
        pageSize,
        marginMm,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消合成，未保留半成品文件。' : res.error);
      } else if (res.kind === 'images-to-pdf') {
        setDoneResult({ outputPath: res.outputPath, pageCount: res.pageCount });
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
        data-testid="images-to-pdf-dialog"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">图片转 PDF</h2>
            <p className="text-xs text-zinc-500">
              支持 JPG / PNG / WebP / TIFF，按每张图比例自动选横竖版；<strong>不支持 HEIC 格式</strong>。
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

        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            disabled={running}
            onClick={() => void addImages()}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            ＋ 添加图片
          </button>
          {rows.length > 0 && (
            <button
              type="button"
              disabled={running}
              onClick={() => {
                setRows([]);
                setCustomOutput(false);
                setDoneResult(null);
              }}
              className="text-xs text-zinc-500 hover:text-red-600 disabled:opacity-40"
            >
              清空列表（{rows.length}）
            </button>
          )}
        </div>

        <div className="min-h-36 flex-1 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50/50">
          {rows.length === 0 ? (
            <div className="flex h-36 items-center justify-center text-xs text-zinc-400">
              点击上方「添加图片」选择多张图片（可拖拽调整页序）
            </div>
          ) : (
            <ul className="divide-y divide-zinc-200 bg-white">
              {rows.map((row, idx) => (
                <li
                  key={row.id}
                  draggable={!running}
                  onDragStart={() => setDraggingId(row.id)}
                  onDragOver={(e) => {
                    if (draggingId !== null && draggingId !== row.id) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggingId !== null) {
                      const from = rows.findIndex((r) => r.id === draggingId);
                      moveRow(from, idx);
                    }
                    setDraggingId(null);
                  }}
                  onDragEnd={() => setDraggingId(null)}
                  className="flex items-center gap-2 px-3 py-2 text-xs"
                >
                  <span className="cursor-grab text-zinc-400">⋮⋮</span>
                  <span className="w-5 text-center font-mono text-zinc-400">{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-zinc-800">{row.name}</div>
                    <div className="truncate font-mono text-[10px] text-zinc-400">{row.path}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={running || idx === 0}
                      onClick={() => moveRow(idx, idx - 1)}
                      className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={running || idx === rows.length - 1}
                      onClick={() => moveRow(idx, idx + 1)}
                      className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                      className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 尺寸与边距 */}
        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-zinc-500">页面尺寸</span>
            {(
              [
                ['a4', 'A4'],
                ['letter', 'Letter'],
                ['image', '与图片同大'],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className="flex items-center gap-1">
                <input
                  type="radio"
                  checked={pageSize === id}
                  disabled={running}
                  onChange={() => setPageSize(id)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <label className="flex items-center gap-1.5">
            <span className="text-zinc-500">边距（mm）</span>
            <input
              type="number"
              min={0}
              max={50}
              disabled={running}
              value={marginMm}
              onChange={(e) => setMarginMm(Math.max(0, Number(e.target.value) || 0))}
              className="w-16 rounded border border-zinc-300 px-2 py-1 text-center outline-none focus:border-blue-500"
            />
          </label>
        </div>

        <div className="mt-2.5 flex items-center gap-2 text-xs">
          <span className="shrink-0 text-zinc-500">输出文件</span>
          <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
            {outputPath || '添加图片后自动生成同目录「图名_转PDF.pdf」'}
          </div>
          <button
            type="button"
            disabled={running || rows.length === 0}
            onClick={() => void pickOutput()}
            className="shrink-0 rounded border border-zinc-300 px-2.5 py-1.5 hover:bg-zinc-100 disabled:opacity-40"
          >
            更改…
          </button>
        </div>

        {running && progress !== null && (
          <div className="mt-3 space-y-1.5 rounded-lg border border-blue-100 bg-blue-50/50 p-3 text-xs">
            <div className="flex justify-between text-blue-800">
              <span>{progress.message}</span>
              <span>{progress.percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-blue-100">
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress.percent}%` }} />
            </div>
          </div>
        )}

        {error !== null && <div className="mt-2 text-xs text-red-600">{error}</div>}

        {doneResult !== null && (
          <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            <div className="font-medium">
              已生成 PDF（共 {doneResult.pageCount} 页）：{fileNameOf(doneResult.outputPath)}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = doneResult.outputPath;
                  setOpen(false);
                  onOpenPath(p);
                }}
                className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
              >
                打开生成的 PDF
              </button>
              <button
                type="button"
                onClick={() => window.kaijuan.shell.openPath(doneResult.outputPath)}
                className="rounded border border-emerald-300 bg-white px-3 py-1 text-emerald-800 hover:bg-emerald-100"
              >
                打开所在文件夹
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          {running ? (
            <button
              type="button"
              onClick={() => void window.kaijuan.jobs.cancel(jobId)}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消合成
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
                disabled={rows.length === 0}
                onClick={() => void start()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                开始转换（{rows.length} 张）
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
