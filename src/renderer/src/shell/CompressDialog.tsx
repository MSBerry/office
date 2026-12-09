// PDF 压缩弹窗（设计 §7.4）：
// - 既支持文档内「转换」功能区压缩当前文档，也支持首页右侧「批量压缩」一次选多份 PDF；
// - 三档参数：轻度 200/85、中度 150/75（默认）、强力 100/45；CMYK/JBIG2/JP2 原样保留；
// - 压完反而变大或基本没变时不输出新文件，提示「这个文件已经没什么可压的」。
import { useEffect, useState } from 'react';
import type { CompressItemResult, CompressPresetId, JobProgress } from '@shared/jobs.ts';
import { useShellStore } from './store.ts';

function fileNameOf(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] ?? p;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

const PRESETS: { id: CompressPresetId; title: string; desc: string }[] = [
  { id: 'light', title: '轻度（200 DPI / 质量 85）', desc: '100% 缩放几乎无差别，适合重要图文稿' },
  { id: 'medium', title: '中度（150 DPI / 质量 75，推荐）', desc: '屏幕阅读清晰且体积明显下降' },
  { id: 'strong', title: '强力（100 DPI / 质量 45）', desc: '最大限度减小体积，适合邮件发送' },
];

export function CompressDialog({
  onOpenPath,
}: {
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const compressTarget = useShellStore((s) => s.compressTarget);
  const setCompressTarget = useShellStore((s) => s.setCompressTarget);

  const open = compressTarget !== null;
  const isBatch = compressTarget === 'batch';

  const [files, setFiles] = useState<string[]>([]);
  const [preset, setPreset] = useState<CompressPresetId>('medium');
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<CompressItemResult[] | null>(null);

  useEffect(() => {
    if (compressTarget === null) return;
    setError(null);
    setResults(null);
    setProgress(null);
    if (compressTarget === 'batch') {
      setFiles([]);
    } else {
      setFiles([compressTarget]);
    }
  }, [compressTarget]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  if (!open) return null;

  const running = jobId !== null;

  async function addFiles(): Promise<void> {
    const picked = await window.kaijuan.dialog.openFiles('选择要批量压缩的 PDF 文件');
    if (picked.length === 0) return;
    setResults(null);
    setFiles((prev) => {
      const existing = new Set(prev.map((p) => p.toLowerCase()));
      return [...prev, ...picked.filter((p) => !existing.has(p.toLowerCase()))];
    });
  }

  async function start(): Promise<void> {
    if (files.length === 0) {
      setError('请先选择至少一个 PDF 文件');
      return;
    }
    setError(null);
    setResults(null);
    const id = `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 0, message: '正在分析文档图像…' });

    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'compress',
        jobId: id,
        inputs: files,
        preset,
      });
      if (!res.ok) {
        setError(res.cancelled ? '已取消压缩，未保留半成品文件。' : res.error);
      } else if (res.kind === 'compress') {
        setResults(res.items);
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
        if (!running) setCompressTarget(null);
      }}
    >
      <div
        data-testid="compress-dialog"
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">
              {isBatch ? '批量压缩 PDF' : '压缩当前 PDF'}
            </h2>
            <p className="text-xs text-zinc-500">
              输出为同目录「原名_压缩.pdf」，绝不覆盖源文件；CMYK 印刷图原样保留不偏色。
            </p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => setCompressTarget(null)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto text-xs">
          {/* 文件列表（批量模式可增删，单文档模式展示当前路径） */}
          {isBatch ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void addFiles()}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  ＋ 添加 PDF 文件
                </button>
                {files.length > 0 && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setFiles([])}
                    className="text-zinc-500 hover:text-red-600"
                  >
                    清空（{files.length}）
                  </button>
                )}
              </div>
              <div className="max-h-36 overflow-y-auto rounded-lg border border-zinc-200 bg-zinc-50/50">
                {files.length === 0 ? (
                  <div className="py-8 text-center text-zinc-400">请选择要压缩的多个 PDF 文件</div>
                ) : (
                  <ul className="divide-y divide-zinc-200 bg-white">
                    {files.map((f) => (
                      <li key={f} className="flex items-center justify-between gap-2 px-3 py-1.5">
                        <span className="truncate font-medium text-zinc-800" title={f}>
                          {fileNameOf(f)}
                        </span>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => setFiles((prev) => prev.filter((x) => x !== f))}
                          className="text-zinc-400 hover:text-red-600"
                        >
                          ✕
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-[11px] text-zinc-600">
              {files[0]}
            </div>
          )}

          {/* 压缩档位 */}
          <div className="space-y-1.5">
            <div className="font-medium text-zinc-700">压缩强度</div>
            {PRESETS.map((p) => (
              <label
                key={p.id}
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 transition-colors ${
                  preset === p.id ? 'border-blue-500 bg-blue-50/50' : 'border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <input
                  type="radio"
                  name="compress-preset"
                  checked={preset === p.id}
                  disabled={running}
                  onChange={() => setPreset(p.id)}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-medium text-zinc-900">{p.title}</div>
                  <div className="text-[11px] text-zinc-500">{p.desc}</div>
                </div>
              </label>
            ))}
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

          {results !== null && (
            <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white">
              {results.map((item) => {
                const savedPct =
                  item.beforeBytes > 0
                    ? Math.round(((item.beforeBytes - item.afterBytes) / item.beforeBytes) * 100)
                    : 0;
                return (
                  <li key={item.inputPath} className="space-y-1 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-zinc-800">{fileNameOf(item.inputPath)}</span>
                      {item.skipped ? (
                        <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                          {item.reason ?? '这个文件已经没什么可压的'}
                        </span>
                      ) : (
                        <span className="shrink-0 font-medium text-emerald-700">
                          {formatBytes(item.beforeBytes)} → {formatBytes(item.afterBytes)}（省 {savedPct}%）
                        </span>
                      )}
                    </div>
                    {!item.skipped && item.outputPath !== undefined && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const target = item.outputPath!;
                            setCompressTarget(null);
                            onOpenPath(target);
                          }}
                          className="rounded bg-emerald-600 px-2.5 py-0.5 text-[11px] text-white hover:bg-emerald-700"
                        >
                          打开
                        </button>
                        <button
                          type="button"
                          onClick={() => window.kaijuan.shell.openPath(item.outputPath!)}
                          className="rounded border border-zinc-300 px-2.5 py-0.5 text-[11px] text-zinc-700 hover:bg-zinc-100"
                        >
                          打开所在文件夹
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          {running ? (
            <button
              type="button"
              onClick={() => void window.kaijuan.jobs.cancel(jobId)}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消压缩
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setCompressTarget(null)}
                className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
              >
                关闭
              </button>
              <button
                type="button"
                data-testid="btn-start-compress"
                disabled={files.length === 0}
                onClick={() => void start()}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                开始压缩
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
