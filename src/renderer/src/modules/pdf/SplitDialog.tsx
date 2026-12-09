// 拆分 PDF 弹窗（设计 §7.2）：
// 1. 每 N 页一份
// 2. 按页码范围（每段输出一份，如 `1-3, 5, 8-10`）
// 3. 按一级书签
// 在后台任务进程执行，实时显示进度并可取消；绝不覆盖源文件；完成后支持直接打开或定位文件夹。
import { useEffect, useMemo, useState } from 'react';
import { useOutline, useOutlineState } from '@embedpdf/react/outline';
import { usePageList } from '@embedpdf/react/runtime';
import type { JobProgress } from '@shared/jobs.ts';
import {
  planSplitByBookmarks,
  planSplitByChunk,
  planSplitByRanges,
  type TopBookmark,
} from '@shared/split-plan.ts';
import { useShellStore } from '@renderer/shell/store.ts';
import { samePageRef } from './usePageActions.ts';

type SplitMode = 'chunk' | 'ranges' | 'bookmarks';

function dirOf(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return idx > 0 ? filePath.slice(0, idx) : filePath;
}

export function SplitDialog({
  docPath,
  onOpenPath,
}: {
  docPath: string;
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.splitOpen);
  const setOpen = useShellStore((s) => s.setSplitOpen);
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const pages = usePageList();
  const outline = useOutline();
  const outlineStatus = useOutlineState((s) => s.status);
  const outlineItems = useOutlineState((s) => s.items);

  const [mode, setMode] = useState<SplitMode>('chunk');
  const [chunkSize, setChunkSize] = useState('5');
  const [rangeSpec, setRangeSpec] = useState('');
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
    void outline.ensureLoaded().catch(() => {});
  }, [docPath, open, outline]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  const topBookmarks = useMemo<TopBookmark[]>(() => {
    const tops = outlineItems.filter((item) => item.parent === null);
    const list: TopBookmark[] = [];
    for (const item of tops) {
      if (item.target?.kind !== 'goto') continue;
      const targetPage = item.target.destination.page;
      const idx = pages.findIndex((p) => samePageRef(p.ref, targetPage));
      if (idx >= 0) {
        list.push({ title: item.title, page: idx + 1 });
      }
    }
    return list;
  }, [outlineItems, pages]);

  const plan = useMemo(() => {
    if (mode === 'chunk') {
      const n = Number.parseInt(chunkSize.trim(), 10);
      return planSplitByChunk(pages.length, n);
    }
    if (mode === 'ranges') {
      return planSplitByRanges(pages.length, rangeSpec);
    }
    return planSplitByBookmarks(pages.length, topBookmarks);
  }, [chunkSize, mode, pages.length, rangeSpec, topBookmarks]);

  if (!open) return null;

  const running = jobId !== null;

  async function pickOutputDir(): Promise<void> {
    const picked = await window.kaijuan.dialog.openDirectory(outputDir, '选择拆分输出文件夹');
    if (picked !== undefined) setOutputDir(picked);
  }

  async function startSplit(): Promise<void> {
    if (!plan.ok) {
      setError(plan.error);
      return;
    }
    setError(null);
    setOutputPaths(null);
    const id = `split-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 0, message: '正在准备拆分…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'split',
        jobId: id,
        sourcePath: docPath,
        outputDir,
        parts: plan.parts,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消拆分，未保留半成品文件。' : res.error);
      } else if (res.kind === 'split') {
        setOutputPaths(res.outputPaths);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setJobId(null);
    }
  }

  async function cancelSplit(): Promise<void> {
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
        data-testid="split-dialog"
        className="w-full max-w-lg rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">拆分 PDF</h2>
          <button
            type="button"
            disabled={running}
            onClick={() => setOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        {activeTab?.dirty && (
          <div className="mb-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            提示：当前文档有未保存的页面改动，拆分会按磁盘上已保存的原文件执行。如需包含最新改动，请先按 Ctrl+S 保存。
          </div>
        )}

        <div className="space-y-3">
          {/* 拆分方式 */}
          <div className="space-y-2 rounded-lg border border-zinc-200 p-3 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="split-mode"
                checked={mode === 'chunk'}
                disabled={running}
                onChange={() => setMode('chunk')}
              />
              <span>每</span>
              <input
                type="number"
                min={1}
                max={Math.max(1, pages.length)}
                value={chunkSize}
                disabled={running || mode !== 'chunk'}
                onChange={(e) => setChunkSize(e.target.value)}
                className="w-16 rounded border border-zinc-300 px-2 py-1 text-center outline-none focus:border-blue-500 disabled:bg-zinc-100"
              />
              <span>页一份（当前文档共 {pages.length} 页）</span>
            </label>

            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="split-mode"
                checked={mode === 'ranges'}
                disabled={running}
                onChange={() => setMode('ranges')}
              />
              <span>按页码范围：</span>
              <input
                type="text"
                value={rangeSpec}
                disabled={running || mode !== 'ranges'}
                onChange={(e) => setRangeSpec(e.target.value)}
                placeholder="每段输出一份，如 1-3, 5, 8-10"
                className="min-w-0 flex-1 rounded border border-zinc-300 px-2 py-1 outline-none focus:border-blue-500 disabled:bg-zinc-100"
              />
            </label>

            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="split-mode"
                checked={mode === 'bookmarks'}
                disabled={running}
                onChange={() => setMode('bookmarks')}
              />
              <span>
                按一级书签拆分
                {outlineStatus === 'loading'
                  ? '（正在读取目录…）'
                  : `（检测到 ${topBookmarks.length} 个一级书签）`}
              </span>
            </label>
          </div>

          {/* 预计输出预览 */}
          <div className="rounded bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
            {plan.ok ? (
              <span>
                预计生成 <strong className="text-zinc-900">{plan.parts.length}</strong> 个 PDF 文件（文件名形如{' '}
                <span className="font-mono">原名_拆分_{plan.parts[0]?.label}.pdf</span>，绝不覆盖源文件）。
              </span>
            ) : (
              <span className="text-amber-700">{plan.error}</span>
            )}
          </div>

          {/* 输出目录 */}
          <div className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-zinc-500">输出位置</span>
            <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
              {outputDir}
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => void pickOutputDir()}
              className="shrink-0 rounded border border-zinc-300 px-2.5 py-1.5 hover:bg-zinc-100 disabled:opacity-40"
            >
              更改…
            </button>
          </div>

          {/* 进度条 */}
          {running && progress !== null && (
            <div className="space-y-1.5 rounded-lg border border-blue-100 bg-blue-50/50 p-3 text-xs">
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

          {error !== null && <div className="text-xs text-red-600">{error}</div>}

          {/* 完成结果 */}
          {outputPaths !== null && (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              <div className="font-medium">拆分完成，共生成 {outputPaths.length} 个文件。</div>
              <div className="flex flex-wrap gap-2">
                {outputPaths[0] !== undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      const first = outputPaths[0]!;
                      setOpen(false);
                      onOpenPath(first);
                    }}
                    className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                  >
                    打开第一个文件
                  </button>
                )}
                {outputPaths[0] !== undefined && (
                  <button
                    type="button"
                    onClick={() => window.kaijuan.shell.openPath(outputPaths[0]!)}
                    className="rounded border border-emerald-300 bg-white px-3 py-1 text-emerald-800 hover:bg-emerald-100"
                  >
                    打开所在文件夹
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {running ? (
            <button
              type="button"
              onClick={() => void cancelSplit()}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消拆分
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
                disabled={!plan.ok}
                onClick={() => void startSplit()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                开始拆分
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
