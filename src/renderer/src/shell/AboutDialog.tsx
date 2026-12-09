import { useEffect, useState } from 'react';
import type { UpdaterStatus } from '@shared/ipc.ts';
import { useShellStore } from './store.ts';

function updaterStatusText(s: UpdaterStatus): string {
  switch (s.kind) {
    case 'idle': return '未检查';
    case 'checking': return '正在检查更新…';
    case 'available': return `发现新版本 ${s.version}，正在下载`;
    case 'none': return '已是最新版本';
    case 'downloading': return `正在下载 ${s.percent}%`;
    case 'downloaded': return `${s.version} 已下载，重启后生效`;
    case 'error': return `上次检查更新失败：${s.message}`;
  }
}

export function AboutDialog(): React.JSX.Element | null {
  const open = useShellStore((s) => s.aboutOpen);
  const setAboutOpen = useShellStore((s) => s.setAboutOpen);
  const appInfo = useShellStore((s) => s.appInfo);
  const updaterStatus = useShellStore((s) => s.updaterStatus);
  const [showNotices, setShowNotices] = useState(false);
  const [notices, setNotices] = useState<string>();

  useEffect(() => {
    if (!open || !showNotices || notices !== undefined) return;
    void window.kaijuan.app.notices().then(setNotices);
  }, [open, showNotices, notices]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => setAboutOpen(false)}
    >
      <div
        role="dialog"
        aria-label="关于开卷办公"
        className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-zinc-900">关于开卷办公</h2>
          <button
            type="button"
            aria-label="关闭关于弹窗"
            onClick={() => setAboutOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-auto px-5 py-4 text-sm text-zinc-700">
          <div className="space-y-1">
            <div className="font-semibold text-zinc-900">
              开卷办公（kaijuan-office）{' '}
              {appInfo === undefined ? '' : `${appInfo.version}${appInfo.prerelease ? '（预发布）' : ''}`}
            </div>
            <div className="text-xs text-zinc-500">
              开源协议：Apache-2.0 · 离线本地运行，仅在检查更新时联网
            </div>
          </div>

          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs">
            <div className="font-medium text-zinc-700">自动更新</div>
            <div className="mt-1 text-zinc-600">{updaterStatusText(updaterStatus)}</div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void window.kaijuan.updater.check()}
                className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
              >
                检查更新
              </button>
              {updaterStatus.kind === 'downloaded' && (
                <button
                  type="button"
                  onClick={() => window.kaijuan.updater.install()}
                  className="rounded bg-blue-600 px-2.5 py-1 text-white hover:bg-blue-700"
                >
                  重启并安装更新
                </button>
              )}
              <button
                type="button"
                onClick={() => window.kaijuan.log.revealFolder()}
                className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
              >
                打开日志文件夹
              </button>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowNotices((v) => !v)}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              {showNotices ? '收起第三方许可声明' : '查看第三方许可声明（THIRD_PARTY_NOTICES）'}
            </button>
            {showNotices && (
              <pre className="mt-2 max-h-60 overflow-auto rounded border border-zinc-200 bg-zinc-50 p-3 font-mono text-[11px] whitespace-pre-wrap text-zinc-600">
                {notices ?? '读取中…'}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
