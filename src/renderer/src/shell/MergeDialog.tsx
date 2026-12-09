// 合并 PDF 弹窗（设计 §5、§7.2）：
// 首页右侧入口触发；支持多选文件、拖拽或按钮调序、每文件可选页码范围；
// 在独立任务进程运行，可实时看进度与取消，绝不覆盖源文件，完成后可直接打开或定位文件夹。
import { useEffect, useState } from 'react';
import type { JobProgress } from '@shared/jobs.ts';
import { useShellStore } from './store.ts';

interface MergeRow {
  id: string;
  path: string;
  name: string;
  range: string;
}

function fileNameOf(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] ?? p;
}

export function MergeDialog({
  onOpenPath,
}: {
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.mergeOpen);
  const setOpen = useShellStore((s) => s.setMergeOpen);

  const [rows, setRows] = useState<MergeRow[]>([]);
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

  // 首个文件变化且用户未手工指定输出路径时，自动生成「第一个文件名_合并.pdf」
  const firstPath = rows[0]?.path;
  useEffect(() => {
    if (customOutput || firstPath === undefined) {
      if (firstPath === undefined && !customOutput) setOutputPath('');
      return;
    }
    let cancelled = false;
    void window.kaijuan.files.defaultDerivedPath(firstPath, '合并').then((derived) => {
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

  async function addFiles(): Promise<void> {
    const picked = await window.kaijuan.dialog.openFiles('选择要合并的 PDF 文件');
    if (picked.length === 0) return;
    setDoneResult(null);
    setError(null);
    setRows((prev) => [
      ...prev,
      ...picked.map((p, idx) => ({
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        path: p,
        name: fileNameOf(p),
        range: '',
      })),
    ]);
  }

  function removeRow(id: string): void {
    setRows((prev) => prev.filter((r) => r.id !== id));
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

  function reorderById(fromId: string, toId: string): void {
    if (fromId === toId) return;
    const fromIdx = rows.findIndex((r) => r.id === fromId);
    const toIdx = rows.findIndex((r) => r.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    moveRow(fromIdx, toIdx);
  }

  async function pickOutputPath(): Promise<void> {
    const picked = await window.kaijuan.dialog.saveFile(outputPath || undefined, '选择合并结果保存位置');
    if (picked !== undefined) {
      setCustomOutput(true);
      setOutputPath(picked);
    }
  }

  async function startMerge(): Promise<void> {
    if (rows.length < 2) {
      setError('请至少添加 2 个 PDF 文件再合并。');
      return;
    }
    if (outputPath.trim() === '') {
      setError('请选择输出文件路径。');
      return;
    }
    setError(null);
    setDoneResult(null);
    const id = `merge-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 0, message: '正在启动合并任务…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'merge',
        jobId: id,
        inputs: rows.map((r) => ({ path: r.path, range: r.range.trim() || undefined })),
        outputPath,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消合并，未保留半成品文件。' : res.error);
      } else if (res.kind === 'merge') {
        setDoneResult({ outputPath: res.outputPath, pageCount: res.pageCount });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setJobId(null);
    }
  }

  async function cancelMerge(): Promise<void> {
    if (jobId === null) return;
    await window.kaijuan.jobs.cancel(jobId);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!running) setOpen(false);
      }}
    >
      <div
        data-testid="merge-dialog"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">合并 PDF</h2>
            <p className="text-xs text-zinc-500">支持拖拽调整顺序，每个文件可单独填写页码范围（留空表示全部页面）</p>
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

        {/* 操作行 */}
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            disabled={running}
            onClick={() => void addFiles()}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            ＋ 添加 PDF 文件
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

        {/* 文件列表 */}
        <div className="min-h-40 flex-1 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50/50">
          {rows.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-xs text-zinc-400">
              点击上方「添加 PDF 文件」选择 2 个或更多 PDF 文档
            </div>
          ) : (
            <ul className="divide-y divide-zinc-200 bg-white">
              {rows.map((row, idx) => (
                <li
                  key={row.id}
                  draggable={!running}
                  onDragStart={(e) => {
                    setDraggingId(row.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (draggingId !== null && draggingId !== row.id) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggingId !== null) reorderById(draggingId, row.id);
                    setDraggingId(null);
                  }}
                  onDragEnd={() => setDraggingId(null)}
                  className={`flex items-center gap-2 px-3 py-2 text-xs ${
                    draggingId === row.id ? 'opacity-50' : ''
                  }`}
                >
                  <span className="cursor-grab text-zinc-400 select-none" title="拖拽调序">
                    ⋮⋮
                  </span>
                  <span className="w-5 shrink-0 text-center font-mono text-zinc-400">{idx + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-zinc-800" title={row.path}>
                      {row.name}
                    </div>
                    <div className="truncate font-mono text-[10px] text-zinc-400">{row.path}</div>
                  </div>
                  <input
                    type="text"
                    disabled={running}
                    value={row.range}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, range: val } : r)));
                    }}
                    placeholder="全部页，如 1-3,5"
                    className="w-32 shrink-0 rounded border border-zinc-300 px-2 py-1 text-xs outline-none focus:border-blue-500 disabled:bg-zinc-100"
                  />
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={running || idx === 0}
                      title="上移"
                      onClick={() => moveRow(idx, idx - 1)}
                      className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={running || idx === rows.length - 1}
                      title="下移"
                      onClick={() => moveRow(idx, idx + 1)}
                      className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      title="移除"
                      onClick={() => removeRow(row.id)}
                      className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 输出路径 */}
        <div className="mt-3 flex items-center gap-2 text-xs">
          <span className="shrink-0 text-zinc-500">输出文件</span>
          <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
            {outputPath || '添加文件后自动生成同目录「原名_合并.pdf」'}
          </div>
          <button
            type="button"
            disabled={running || rows.length === 0}
            onClick={() => void pickOutputPath()}
            className="shrink-0 rounded border border-zinc-300 px-2.5 py-1.5 hover:bg-zinc-100 disabled:opacity-40"
          >
            更改…
          </button>
        </div>

        {/* 进度条 */}
        {running && progress !== null && (
          <div className="mt-3 space-y-1.5 rounded-lg border border-blue-100 bg-blue-50/50 p-3 text-xs">
            <div className="flex justify-between text-blue-800">
              <span>{progress.message}</span>
              <span>{progress.percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-blue-100">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {error !== null && <div className="mt-2 text-xs text-red-600">{error}</div>}

        {doneResult !== null && (
          <div className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            <div className="font-medium">
              合并完成（共 {doneResult.pageCount} 页）：{fileNameOf(doneResult.outputPath)}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = doneResult.outputPath;
                  setOpen(false);
                  onOpenPath(target);
                }}
                className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
              >
                打开合并后的文件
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
              onClick={() => void cancelMerge()}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消合并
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
                disabled={rows.length < 2}
                onClick={() => void startMerge()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                开始合并（{rows.length} 个文件）
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
