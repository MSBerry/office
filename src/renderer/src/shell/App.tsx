import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Engine, HostFetch } from '@embedpdf/core';
import { Viewer, useDocuments } from '@embedpdf/react/runtime';
import { useStage } from '@embedpdf/react/stage';
import { createPdfEngine } from '@renderer/modules/pdf/engine.ts';
import { pdfModule } from '@renderer/modules/pdf/PdfModule.tsx';
import { createPdfPlugins } from '@renderer/modules/pdf/plugins.ts';
import { AboutDialog } from './AboutDialog.tsx';
import { HomePage } from './HomePage.tsx';
import type { DocumentModule } from './module.ts';
import { Ribbon } from './Ribbon.tsx';
import { StatusBar } from './StatusBar.tsx';
import { useShellStore } from './store.ts';
import { TitleBar } from './TitleBar.tsx';

const MODULES: readonly DocumentModule[] = [pdfModule];

function resolveModuleForPath(path: string): DocumentModule | undefined {
  const lower = path.toLowerCase();
  return MODULES.find((m) => m.extensions.some((ext) => lower.endsWith(ext)));
}

/**
 * 渲染进程侧的 fetch 适配：让 EmbedPDF 从主进程注册的 kaijuan-file://<token> 协议流式读取 PDF，
 * 不经过 IPC 整份拷贝（spec §4.1）。
 */
const hostFetch: HostFetch = (url, init) => window.fetch(url, { signal: init.signal });

function ShellWorkspace({ pendingPaths }: { pendingPaths: React.RefObject<string[]> }): React.JSX.Element {
  const documents = useDocuments();
  const stage = useStage();

  const tabs = useShellStore((s) => s.tabs);
  const activeTabId = useShellStore((s) => s.activeTabId);
  const noticeBanner = useShellStore((s) => s.noticeBanner);
  const toastError = useShellStore((s) => s.toastError);
  const setRecent = useShellStore((s) => s.setRecent);
  const setActiveTab = useShellStore((s) => s.setActiveTab);
  const addOrActivateTab = useShellStore((s) => s.addOrActivateTab);
  const removeTab = useShellStore((s) => s.removeTab);
  const setSearchOpen = useShellStore((s) => s.setSearchOpen);
  const setPrintOpen = useShellStore((s) => s.setPrintOpen);
  const dismissNotice = useShellStore((s) => s.dismissNotice);
  const setToastError = useShellStore((s) => s.setToastError);

  const [dragOver, setDragOver] = useState(false);

  const openPath = useCallback(
    async (rawPath: string): Promise<void> => {
      const mod = resolveModuleForPath(rawPath);
      if (mod === undefined) {
        setToastError('第一期仅支持打开 PDF 文档（.pdf）。');
        return;
      }
      setToastError(null);
      try {
        const auth = await window.kaijuan.files.authorize(rawPath);
        const { existed, tab } = addOrActivateTab({
          id: auth.token,
          kind: 'pdf',
          path: auth.path,
          name: auth.name,
          url: auth.url,
          token: auth.token,
          sizeBytes: auth.sizeBytes,
        });
        if (existed) {
          documents.setActive(tab.id);
        } else {
          void documents
            .open({ kind: 'url', url: auth.url, id: tab.id }, { name: auth.name, activate: true })
            .catch(() => {
              // 损坏/失败文档的状态会直接由 DocumentGate.error 呈现，这里不重复吞报
            });
        }
        const recent = await window.kaijuan.recent.list();
        setRecent(recent);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        window.kaijuan.log.write(`打开文件失败 ${rawPath}: ${msg}`);
        setToastError(`无法打开文件：${msg}`);
      }
    },
    [addOrActivateTab, documents, setRecent, setToastError],
  );

  const openDialog = useCallback(async (): Promise<void> => {
    const picked = await window.kaijuan.dialog.openFile();
    if (picked !== undefined) await openPath(picked);
  }, [openPath]);

  const selectTab = useCallback(
    (id: string): void => {
      setActiveTab(id);
      if (id !== 'home') {
        documents.setActive(id);
      }
    },
    [documents, setActiveTab],
  );

  const closeTab = useCallback(
    (id: string): void => {
      const removed = removeTab(id);
      if (removed === undefined) return;
      void documents.close(removed.id).catch(() => {});
      window.kaijuan.files.revoke(removed.token);
      const nextActive = useShellStore.getState().activeTabId;
      if (nextActive !== 'home') {
        documents.setActive(nextActive);
      }
    },
    [documents, removeTab],
  );

  // 引擎就绪后，消费启动参数或早期双击送来的文件路径，并持续监听 second-instance
  useEffect(() => {
    const queued = pendingPaths.current.splice(0);
    for (const p of queued) {
      void openPath(p);
    }
    return window.kaijuan.onOpenFile((p) => {
      void openPath(p);
    });
  }, [openPath, pendingPaths]);

  // 全局快捷键：Ctrl+O / Ctrl+F / Ctrl+P / Ctrl+W / Ctrl+± / Ctrl+0
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'o') {
        e.preventDefault();
        void openDialog();
        return;
      }
      const curTabId = useShellStore.getState().activeTabId;
      if (curTabId === 'home') return;
      if (key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (key === 'p') {
        e.preventDefault();
        setPrintOpen(true);
      } else if (key === 'w') {
        e.preventDefault();
        closeTab(curTabId);
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        stage.zoomIn();
      } else if (key === '-') {
        e.preventDefault();
        stage.zoomOut();
      } else if (key === '0') {
        e.preventDefault();
        stage.zoomTo({ level: 1 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeTab, openDialog, setPrintOpen, setSearchOpen, stage]);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activeModule = activeTab === undefined ? undefined : resolveModuleForPath(activeTab.path);
  const ActiveDocView = activeModule?.DocumentView;

  return (
    <div
      className="relative flex h-screen w-screen flex-col overflow-hidden bg-zinc-50 text-zinc-800"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        setDragOver(false);
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        for (const file of Array.from(e.dataTransfer.files)) {
          const filePath = window.kaijuan.files.pathForFile(file);
          if (filePath !== '') void openPath(filePath);
        }
      }}
    >
      <TitleBar onSelectTab={selectTab} onCloseTab={closeTab} />

      {activeModule !== undefined && <Ribbon module={activeModule} onOpenFile={() => void openDialog()} />}

      {/* 8 标签 / 大文件温和提示条 */}
      {noticeBanner !== null && (
        <div className="flex shrink-0 items-center justify-between bg-amber-50 px-4 py-1.5 text-xs text-amber-800 border-b border-amber-200">
          <span>{noticeBanner}</span>
          <button
            type="button"
            onClick={dismissNotice}
            className="rounded px-2 py-0.5 text-amber-700 hover:bg-amber-100"
          >
            知道了
          </button>
        </div>
      )}

      {/* 可预期错误提示条 */}
      {toastError !== null && (
        <div className="flex shrink-0 items-center justify-between bg-red-50 px-4 py-1.5 text-xs text-red-700 border-b border-red-200">
          <span>{toastError}</span>
          <button
            type="button"
            onClick={() => setToastError(null)}
            className="rounded px-2 py-0.5 text-red-700 hover:bg-red-100"
          >
            关闭
          </button>
        </div>
      )}

      <main className="relative min-h-0 flex-1 overflow-hidden">
        {activeTab === undefined || ActiveDocView === undefined ? (
          <HomePage
            onOpenDialog={() => void openDialog()}
            onOpenPath={(p) => void openPath(p)}
            onRemoveRecent={(p) => void window.kaijuan.recent.remove(p).then(setRecent)}
            onClearMissingRecent={() => void window.kaijuan.recent.clearMissing().then(setRecent)}
          />
        ) : (
          <ActiveDocView key={activeTab.id} docId={activeTab.id} path={activeTab.path} />
        )}

        {dragOver && (
          <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-blue-500 bg-blue-50/70 text-sm font-medium text-blue-700">
            松开鼠标以打开 PDF 文档
          </div>
        )}
      </main>

      <StatusBar module={activeModule} />
      <AboutDialog />
    </div>
  );
}

export function App(): React.JSX.Element {
  const setAppInfo = useShellStore((s) => s.setAppInfo);
  const setUpdaterStatus = useShellStore((s) => s.setUpdaterStatus);
  const setRecent = useShellStore((s) => s.setRecent);

  const [engine, setEngine] = useState<Engine>();
  const [bootError, setBootError] = useState<string>();
  const pendingPaths = useRef<string[]>([]);
  const plugins = useMemo(() => createPdfPlugins(), []);

  // 在引擎完成初始化之前，先缓存启动参数送来的文件路径，避免丢失
  useEffect(() => {
    if (engine !== undefined) return;
    return window.kaijuan.onOpenFile((p) => {
      pendingPaths.current.push(p);
    });
  }, [engine]);

  useEffect(() => {
    const offStatus = window.kaijuan.updater.onStatus(setUpdaterStatus);
    let cancelled = false;
    let owned: Engine | undefined;

    void (async () => {
      try {
        const [info, recent] = await Promise.all([
          window.kaijuan.app.info(),
          window.kaijuan.recent.list(),
        ]);
        if (cancelled) return;
        setAppInfo(info);
        setRecent(recent);
        const created = await createPdfEngine(info.fontUrl);
        if (cancelled) {
          await created.destroy();
          return;
        }
        owned = created;
        setEngine(created);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          window.kaijuan.log.write(`初始化 PDF 引擎失败: ${msg}`);
          setBootError(msg);
        }
      }
    })();

    return () => {
      cancelled = true;
      offStatus();
      if (owned !== undefined) void owned.destroy();
    };
  }, [setAppInfo, setRecent, setUpdaterStatus]);

  if (bootError !== undefined) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-zinc-50 p-6 text-sm text-zinc-700">
        <div className="font-semibold text-red-700">PDF 引擎初始化失败</div>
        <div className="text-xs text-zinc-500">{bootError}</div>
        <button
          type="button"
          onClick={() => window.kaijuan.log.revealFolder()}
          className="rounded border border-zinc-300 px-3 py-1 text-xs hover:bg-zinc-100"
        >
          打开日志文件夹
        </button>
      </div>
    );
  }

  if (engine === undefined) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500">
        正在启动开卷办公…
      </div>
    );
  }

  return (
    <Viewer
      engine={engine}
      plugins={plugins}
      fetch={hostFetch}
      fallback={
        <div className="flex h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500">
          正在初始化阅读视图…
        </div>
      }
      renderError={(err) => (
        <div className="flex h-screen flex-col items-center justify-center gap-2 bg-zinc-50 p-6 text-sm text-red-700">
          <div>阅读器内核启动失败</div>
          <div className="text-xs text-zinc-500">{err instanceof Error ? err.message : String(err)}</div>
        </div>
      )}
    >
      <ShellWorkspace pendingPaths={pendingPaths} />
    </Viewer>
  );
}
