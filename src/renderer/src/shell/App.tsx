import { useEffect, useState } from 'react';
import type { AppInfo, UpdaterStatus } from '@shared/ipc.ts';
import type { JobResult } from '@shared/jobs.ts';
import { TitleBar } from './TitleBar.tsx';

function statusText(s: UpdaterStatus): string {
  switch (s.kind) {
    case 'idle': return '未检查';
    case 'checking': return '正在检查更新…';
    case 'available': return `发现新版本 ${s.version}，正在下载`;
    case 'none': return '已是最新版本';
    case 'downloading': return `正在下载 ${s.percent}%`;
    case 'downloaded': return `${s.version} 已下载，重启后生效`;
    // 设计 §8：检查更新失败不弹窗，只在这里写明原因
    case 'error': return `上次检查更新失败：${s.message}`;
  }
}

export function App(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo>();
  const [status, setStatus] = useState<UpdaterStatus>({ kind: 'idle' });
  const [opened, setOpened] = useState<string>();
  const [probe, setProbe] = useState<string>();
  const [job, setJob] = useState<JobResult>();

  useEffect(() => {
    void window.kaijuan.app.info().then(setInfo);
    const offStatus = window.kaijuan.updater.onStatus(setStatus);
    const offOpen = window.kaijuan.onOpenFile(setOpened);
    return () => {
      offStatus();
      offOpen();
    };
  }, []);

  /** 走一遍 file:authorize → fetch(kaijuan-file://…)，证明协议链路通了（还不解析 PDF）。 */
  async function openAndProbe(): Promise<void> {
    const path = await window.kaijuan.dialog.openFile();
    if (path === undefined) return;
    setOpened(path);
    const authorized = await window.kaijuan.files.authorize(path);
    const bytes = (await (await fetch(authorized.url)).arrayBuffer()).byteLength;
    setProbe(`${authorized.url} 读到 ${bytes.toLocaleString('zh-CN')} 字节`);
  }

  return (
    <div className="flex h-screen flex-col bg-zinc-50 text-zinc-800">
      <TitleBar />
      <main className="flex-1 space-y-4 overflow-auto p-6 text-sm">
        <h1 className="text-base font-semibold">开卷办公 · M1a 骨架</h1>
        <p className="text-zinc-500">这一版还打不开 PDF。它存在的意义是证明安装、启动、更新这条链路成立。</p>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">版本</div>
          <div>{info === undefined ? '读取中…' : `${info.version}${info.prerelease ? '（预发布）' : ''}`}</div>
          <div className="text-xs text-zinc-500">{statusText(status)}</div>
        </section>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">双击 .pdf 或拖进来的文件</div>
          <div className="font-mono text-xs break-all">{opened ?? '（还没有）'}</div>
          {probe !== undefined && <div className="font-mono text-xs break-all text-zinc-500">{probe}</div>}
        </section>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">任务进程</div>
          <div className="font-mono text-xs break-all">
            {job === undefined ? '（还没跑）' : JSON.stringify(job)}
          </div>
        </section>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void openAndProbe()}>
            打开文件并验证协议
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void window.kaijuan.jobs.run({ kind: 'smoke' }).then(setJob)}>
            跑一次任务进程冒烟
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void window.kaijuan.updater.check()}>
            检查更新
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => window.kaijuan.log.revealFolder()}>
            打开日志文件夹
          </button>
        </div>
      </main>
    </div>
  );
}
