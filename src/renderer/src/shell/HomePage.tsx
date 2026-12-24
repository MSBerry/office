import { useState } from 'react';
import { useShellStore } from './store.ts';

type RecentFilter = 'all' | 'pdf' | 'sheets' | 'word';

interface HomePageProps {
  onOpenDialog(): void;
  onNewSheet(): void;
  onNewWord(): void;
  onSheetToPdf(): void;
  onWordToPdf(): void;
  onOpenPath(path: string): void;
  onRemoveRecent(path: string): void;
  onClearMissingRecent(): void;
}

function isSheetPath(path: string): boolean {
  return /\.(xlsx|csv|tsv)$/i.test(path);
}

function isWordPath(path: string): boolean {
  return /\.(docx|docm|md|markdown|txt)$/i.test(path);
}

function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * 首页（设计 §5）：左侧最近文件，右侧放不针对单个文档的多文件入口（M2 先落「合并 PDF」）。
 */
export function HomePage({
  onOpenDialog,
  onNewSheet,
  onNewWord,
  onSheetToPdf,
  onWordToPdf,
  onOpenPath,
  onRemoveRecent,
  onClearMissingRecent,
}: HomePageProps): React.JSX.Element {
  const recent = useShellStore((s) => s.recent);
  const appInfo = useShellStore((s) => s.appInfo);
  const setMergeOpen = useShellStore((s) => s.setMergeOpen);
  const setImagesToPdfOpen = useShellStore((s) => s.setImagesToPdfOpen);
  const setCompressTarget = useShellStore((s) => s.setCompressTarget);
  const [recentFilter, setRecentFilter] = useState<RecentFilter>('all');

  const missingCount = recent.filter((item) => item.missing).length;
  const pdfCount = recent.filter((item) => !isSheetPath(item.path) && !isWordPath(item.path)).length;
  const sheetCount = recent.filter((item) => isSheetPath(item.path)).length;
  const wordCount = recent.filter((item) => isWordPath(item.path)).length;
  const filteredRecent = recent.filter((item) => {
    if (recentFilter === 'pdf') return !isSheetPath(item.path) && !isWordPath(item.path);
    if (recentFilter === 'sheets') return isSheetPath(item.path);
    if (recentFilter === 'word') return isWordPath(item.path);
    return true;
  });

  return (
    <div className="flex h-full flex-col overflow-auto bg-zinc-50 px-8 py-7 text-zinc-800">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        {/* 顶栏操作区 */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-200 bg-white px-6 py-5 shadow-2xs">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-zinc-900">开卷办公</h1>
            <p className="text-xs text-zinc-500">
              本地离线办公套件（PDF + 表格 + 文字） · 支持将 .pdf / .xlsx / .csv / .docx / .md / .txt 直接拖入窗口打开（Ctrl+O）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="btn-new-word"
              onClick={onNewWord}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white shadow-2xs hover:bg-indigo-700 active:bg-indigo-800"
            >
              新建空白文档
            </button>
            <button
              type="button"
              data-testid="btn-new-sheet"
              onClick={onNewSheet}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow-2xs hover:bg-emerald-700 active:bg-emerald-800"
            >
              新建空白表格
            </button>
            <button
              type="button"
              data-testid="btn-open-file"
              onClick={onOpenDialog}
              className="rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white shadow-2xs hover:bg-blue-700 active:bg-blue-800"
            >
              打开文件
            </button>
          </div>
        </div>

        {/* 主体双栏：左最近文件，右多文件工具 */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_260px]">
          {/* 最近文件 */}
          <section className="rounded-xl border border-zinc-200 bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-5 py-3">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-semibold text-zinc-800">最近文件</h2>
                <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 text-xs">
                  {(
                    [
                      { id: 'all', label: `全部 (${recent.length})` },
                      { id: 'pdf', label: `PDF (${pdfCount})` },
                      { id: 'sheets', label: `表格 (${sheetCount})` },
                      { id: 'word', label: `文字 (${wordCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`recent-filter-${f.id}`}
                      onClick={() => setRecentFilter(f.id)}
                      className={`rounded-md px-2 py-0.5 transition-colors ${
                        recentFilter === f.id
                          ? 'bg-white font-medium text-zinc-900 shadow-2xs'
                          : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              {missingCount > 0 && (
                <button
                  type="button"
                  onClick={onClearMissingRecent}
                  className="rounded px-2 py-1 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                >
                  一键移除失效项（{missingCount}）
                </button>
              )}
            </div>

            {recent.length === 0 ? (
              <div className="px-6 py-14 text-center text-sm text-zinc-400">
                还没有打开过文档。点击上方「新建空白表格」「打开文件」，或直接把 PDF / 表格拖进窗口。
              </div>
            ) : filteredRecent.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-zinc-400">
                当前分类下暂无最近文件。
              </div>
            ) : (
              <ul className="divide-y divide-zinc-100" data-testid="recent-list">
                {filteredRecent.map((item) => {
                  const sheet = isSheetPath(item.path);
                  const word = isWordPath(item.path);
                  return (
                  <li
                    key={item.path}
                    className={`flex items-center justify-between gap-3 px-5 py-3 text-sm ${
                      item.missing ? 'bg-zinc-50/70 text-zinc-400' : 'hover:bg-blue-50/40'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={item.missing}
                      onClick={() => onOpenPath(item.path)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-not-allowed"
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-semibold ${
                          item.missing
                            ? 'bg-zinc-200 text-zinc-400'
                            : sheet
                              ? 'bg-emerald-50 text-emerald-700'
                              : word
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-red-50 text-red-600'
                        }`}
                      >
                        {sheet ? '表格' : word ? '文字' : 'PDF'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className={`truncate font-medium ${item.missing ? 'line-through' : 'text-zinc-900'}`}>
                            {fileNameOf(item.path)}
                          </span>
                          {item.missing && (
                            <span className="shrink-0 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px] text-zinc-500">
                              文件已不存在
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-xs text-zinc-400">{item.path}</div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                      <span className="hidden sm:inline">{formatTime(item.openedAt)}</span>
                      {!item.missing && (
                        <button
                          type="button"
                          onClick={() => window.kaijuan.shell.openPath(item.path)}
                          className="rounded px-2 py-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                          title="打开所在文件夹"
                        >
                          定位
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveRecent(item.path)}
                        className="rounded px-2 py-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
                        title="从最近列表移除"
                      >
                        移除
                      </button>
                    </div>
                  </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 右侧多文件工具区（设计 §5：合并 PDF / 图片转 PDF / 批量压缩） */}
          <aside className="space-y-3">
            <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs">
              <h2 className="text-sm font-semibold text-zinc-800">多文件工具</h2>
              <button
                type="button"
                data-testid="btn-open-merge"
                onClick={() => setMergeOpen(true)}
                className="flex w-full items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-sm font-semibold text-blue-700">
                  合
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-900">合并 PDF</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    把多个 PDF 按顺序合为一份，支持每文件挑页码
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="btn-open-images-to-pdf"
                onClick={() => setImagesToPdfOpen(true)}
                className="flex w-full items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-sm font-semibold text-emerald-700">
                  图
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-900">图片转 PDF</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    JPG / PNG / WebP / TIFF 合成 PDF（不支持 HEIC）
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="btn-open-batch-compress"
                onClick={() => setCompressTarget('batch')}
                className="flex w-full items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-left transition-colors hover:border-amber-300 hover:bg-amber-50/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-sm font-semibold text-amber-700">
                  压
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-900">批量压缩 PDF</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    一次选择多份 PDF 分别减小体积，保留原文件
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="btn-open-sheet-to-pdf"
                onClick={onSheetToPdf}
                className="flex w-full items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-left transition-colors hover:border-teal-300 hover:bg-teal-50/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-100 text-sm font-semibold text-teal-700">
                  表
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-900">表格转 PDF</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    将 .xlsx / .csv 转为可检索矢量 PDF，支持横向适宽
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-testid="btn-open-word-to-pdf"
                onClick={onWordToPdf}
                className="flex w-full items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-sm font-semibold text-indigo-700">
                  文
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-900">文字转 PDF</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    将 .docx / .md / .txt 转为可检索矢量 PDF，保留表格与图片
                  </div>
                </div>
              </button>
            </section>
          </aside>
        </div>

        {/* 底部说明（设计 §5：Windows 默认程序提示） */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>提示：Windows 10/11 下可在任意 .pdf / .xlsx / .csv / .docx / .md / .txt 右键「打开方式」中将开卷办公设为默认程序。</span>
          {appInfo !== undefined && (
            <span>
              版本 {appInfo.version}
              {appInfo.prerelease ? '（预发布）' : ''}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
