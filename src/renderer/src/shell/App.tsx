import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Engine, HostFetch } from '@embedpdf/core';
import { useHistory } from '@embedpdf/react/history';
import { Viewer, useCapability, useDocuments } from '@embedpdf/react/runtime';
import { useStage } from '@embedpdf/react/stage';
import type { RecoverySnapshot, SaveDialogFilter } from '@shared/ipc.ts';
import {
  createBlankWorkbookData,
  inspectCsvLossyContent,
  type SheetSourceFormat,
  type UniverWorkbookData,
} from '@shared/sheets.ts';
import { createBlankWordAst, type KaijuanDocAst, type WordSourceFormat } from '@shared/word.ts';
import { createPdfEngine } from '@renderer/modules/pdf/engine.ts';
import { pdfModule } from '@renderer/modules/pdf/PdfModule.tsx';
import { createPdfPlugins } from '@renderer/modules/pdf/plugins.ts';
import { SignatureFlattenToken } from '@renderer/modules/pdf/signature-flatten-plugin.ts';
import { ExportCsvDialog } from '@renderer/modules/sheets/ExportCsvDialog.tsx';
import {
  PrintExportPdfDialog,
  type SheetPrintDialogMode,
} from '@renderer/modules/sheets/PrintExportPdfDialog.tsx';
import type { SheetsHostHandle } from '@renderer/modules/sheets/SheetsHost.tsx';
import { ExportTextDialog } from '@renderer/modules/word/ExportTextDialog.tsx';
import type { WordHostHandle } from '@renderer/modules/word/WordHost.tsx';
import {
  WordPrintExportPdfDialog,
  type WordPrintDialogMode,
} from '@renderer/modules/word/WordPrintExportPdfDialog.tsx';
import { AboutDialog } from './AboutDialog.tsx';
import { CompressDialog } from './CompressDialog.tsx';
import { HomePage } from './HomePage.tsx';
import { ImagesToPdfDialog } from './ImagesToPdfDialog.tsx';
import { MergeDialog } from './MergeDialog.tsx';
import type { DocumentModule } from './module.ts';
import { Ribbon } from './Ribbon.tsx';
import {
  QuitChecklistDialog,
  SaveChoiceDialog,
  type QuitChecklistState,
  type SaveChoiceDialogState,
} from './SaveDialogs.tsx';
import { StatusBar } from './StatusBar.tsx';
import { useShellStore } from './store.ts';
import { normalizePathKey } from './tabs.ts';
import { TitleBar } from './TitleBar.tsx';

const LazySheetsHost = lazy(() => import('@renderer/modules/sheets/SheetsHost.tsx'));
const LazyWordHost = lazy(() => import('@renderer/modules/word/WordHost.tsx'));

const MODULES: readonly DocumentModule[] = [pdfModule];
const RECOVERY_INTERVAL_MS = 180_000; // 设计 §6：有未保存改动每 3 分钟写一次崩溃恢复副本
const SHEET_EXT_RE = /\.(xlsx|csv|tsv)$/i;
const WORD_EXT_RE = /\.(docx|docm|md|markdown|txt)$/i;

function isSheetPath(path: string): boolean {
  return SHEET_EXT_RE.test(path);
}

function isWordPath(path: string): boolean {
  return WORD_EXT_RE.test(path);
}

function wordFormatFromPath(path: string, fallback: WordSourceFormat = 'docx'): WordSourceFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.docx')) return 'docx';
  return fallback;
}

function saveFiltersForWord(format: WordSourceFormat): SaveDialogFilter[] {
  if (format === 'md') return [{ name: 'Markdown 文档 (.md)', extensions: ['md'] }];
  if (format === 'txt') return [{ name: '纯文本文档 (.txt)', extensions: ['txt'] }];
  return [{ name: 'Word 文档 (.docx)', extensions: ['docx'] }];
}

function sheetFormatFromPath(path: string, fallback: SheetSourceFormat = 'xlsx'): SheetSourceFormat {
  const lower = path.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.tsv')) return 'tsv';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  return fallback;
}

function saveFiltersForSheet(format: SheetSourceFormat): SaveDialogFilter[] {
  if (format === 'csv') return [{ name: 'CSV 表格 (.csv)', extensions: ['csv'] }];
  if (format === 'tsv') return [{ name: 'TSV 表格 (.tsv)', extensions: ['tsv'] }];
  return [{ name: 'Excel 工作簿 (.xlsx)', extensions: ['xlsx'] }];
}

function resolveModuleForPath(path: string): DocumentModule | undefined {
  const lower = path.toLowerCase();
  return MODULES.find((m) => m.extensions.some((ext) => lower.endsWith(ext)));
}

function isEditableFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * 渲染进程侧的 fetch 适配：让 EmbedPDF 从主进程注册的 kaijuan-file://<token> 协议流式读取 PDF，
 * 不经过 IPC 整份拷贝（spec §4.1）。
 */
const hostFetch: HostFetch = (url, init) => window.fetch(url, { signal: init.signal });

function ShellWorkspace({ pendingPaths }: { pendingPaths: React.RefObject<string[]> }): React.JSX.Element {
  const documents = useDocuments();
  const stage = useStage();
  const history = useHistory();
  const sigFlatten = useCapability(SignatureFlattenToken);
  const markTabEdited = useShellStore((s) => s.markTabEdited);
  const setTabDirty = useShellStore((s) => s.setTabDirty);
  const stepTabHistory = useShellStore((s) => s.stepTabHistory);

  const tabs = useShellStore((s) => s.tabs);
  const activeTabId = useShellStore((s) => s.activeTabId);
  const noticeBanner = useShellStore((s) => s.noticeBanner);
  const toastError = useShellStore((s) => s.toastError);
  const toastSuccess = useShellStore((s) => s.toastSuccess);
  const recoveryList = useShellStore((s) => s.recoveryList);
  const setRecent = useShellStore((s) => s.setRecent);
  const setActiveTab = useShellStore((s) => s.setActiveTab);
  const addOrActivateTab = useShellStore((s) => s.addOrActivateTab);
  const removeTab = useShellStore((s) => s.removeTab);
  const markTabSaved = useShellStore((s) => s.markTabSaved);
  const setSearchOpen = useShellStore((s) => s.setSearchOpen);
  const setPrintOpen = useShellStore((s) => s.setPrintOpen);
  const dismissNotice = useShellStore((s) => s.dismissNotice);
  const setToastError = useShellStore((s) => s.setToastError);
  const setToastSuccess = useShellStore((s) => s.setToastSuccess);
  const removeRecoveryItem = useShellStore((s) => s.removeRecoveryItem);

  const [dragOver, setDragOver] = useState(false);
  const [saveDialog, setSaveDialog] = useState<SaveChoiceDialogState | null>(null);
  const [quitState, setQuitState] = useState<QuitChecklistState | null>(null);
  const [sheetsMounted, setSheetsMounted] = useState(false);
  const [wordMounted, setWordMounted] = useState(false);
  const [openingSheetName, setOpeningSheetName] = useState<string | null>(null);
  const [exportCsvState, setExportCsvState] = useState<{
    sourceName: string;
    sourcePath: string;
    workbook: UniverWorkbookData;
  } | null>(null);
  const [exportWordTextState, setExportWordTextState] = useState<{
    sourceName: string;
    sourcePath: string;
    snapshot: { html: string; ast: KaijuanDocAst };
  } | null>(null);
  const [sheetPrintState, setSheetPrintState] = useState<{
    mode: SheetPrintDialogMode;
    sourceName: string;
    sourcePath: string;
    activeSheetId?: string;
    workbook: UniverWorkbookData;
  } | null>(null);
  const [wordPrintState, setWordPrintState] = useState<{
    mode: WordPrintDialogMode;
    sourceName: string;
    sourcePath: string;
    snapshot: { html: string; ast: KaijuanDocAst };
  } | null>(null);

  const sheetsHostRef = useRef<SheetsHostHandle>(null);
  const sheetsReadyRef = useRef(false);
  const pendingSheetWorkbooksRef = useRef<Array<{ unitId: string; data: UniverWorkbookData }>>([]);
  const wordHostRef = useRef<WordHostHandle>(null);
  const wordReadyRef = useRef(false);
  const pendingWordDocsRef = useRef<Array<{ docId: string; html: string; ast: KaijuanDocAst }>>([]);
  const untitledSeqRef = useRef(0);
  const untitledWordSeqRef = useRef(0);

  const flushPendingWords = useCallback((): void => {
    wordReadyRef.current = true;
    const host = wordHostRef.current;
    if (!host) return;
    const queued = pendingWordDocsRef.current.splice(0);
    for (const item of queued) {
      host.openDocument(item.docId, item.html, item.ast);
    }
  }, []);

  const loadWordIntoHost = useCallback((docId: string, html: string, ast: KaijuanDocAst): void => {
    setWordMounted(true);
    if (wordReadyRef.current && wordHostRef.current !== null) {
      wordHostRef.current.openDocument(docId, html, ast);
    } else {
      pendingWordDocsRef.current.push({ docId, html, ast });
    }
  }, []);

  const flushPendingSheets = useCallback((): void => {
    sheetsReadyRef.current = true;
    const host = sheetsHostRef.current;
    if (!host) return;
    const queued = pendingSheetWorkbooksRef.current.splice(0);
    void (async () => {
      for (const item of queued) {
        await host.openWorkbook(item.unitId, item.data);
      }
      const curId = useShellStore.getState().activeTabId;
      const curTab = useShellStore.getState().tabs.find((t) => t.id === curId);
      if (curTab?.kind === 'sheets') {
        host.activateWorkbook(curTab.id);
      }
    })();
  }, []);

  const loadWorkbookIntoHost = useCallback((unitId: string, data: UniverWorkbookData): void => {
    setSheetsMounted(true);
    if (sheetsReadyRef.current && sheetsHostRef.current !== null) {
      void sheetsHostRef.current.openWorkbook(unitId, data);
    } else {
      pendingSheetWorkbooksRef.current.push({ unitId, data });
    }
  }, []);

  // 自动淡出成功提示条
  useEffect(() => {
    if (toastSuccess === null) return;
    const timer = setTimeout(() => setToastSuccess(null), 3500);
    return () => clearTimeout(timer);
  }, [setToastSuccess, toastSuccess]);

  const askSignatureChoice = useCallback(
    (tabName: string): Promise<'overwrite' | 'save-as' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'signature',
          tabName,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askSheetsUnsupportedChoice = useCallback(
    (tabName: string, features: string[]): Promise<'overwrite' | 'save-as' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'sheets-unsupported',
          tabName,
          features,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askWordUnsupportedChoice = useCallback(
    (tabName: string, features: string[]): Promise<'overwrite' | 'save-as' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'word-unsupported',
          tabName,
          features,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askCsvLossChoice = useCallback(
    (tabName: string, reasons: string[]): Promise<'save-xlsx' | 'save-csv' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'csv-loss',
          tabName,
          reasons,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askConflictChoice = useCallback(
    (tabName: string): Promise<'overwrite' | 'save-as' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'conflict',
          tabName,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askLockedChoice = useCallback(
    (tabName: string): Promise<'save-as' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'locked',
          tabName,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const askCloseTabChoice = useCallback(
    (tabName: string): Promise<'save' | 'discard' | 'cancel'> =>
      new Promise((resolve) => {
        setSaveDialog({
          kind: 'close-tab',
          tabName,
          resolve: (choice) => {
            setSaveDialog(null);
            resolve(choice);
          },
        });
      }),
    [],
  );

  const createNewSheet = useCallback((): void => {
    setToastError(null);
    untitledSeqRef.current += 1;
    const seq = untitledSeqRef.current;
    const unitId = `sheet-new-${Date.now()}-${seq}`;
    const name = `未命名表格 ${seq}.xlsx`;
    const blank = createBlankWorkbookData(unitId, name);
    addOrActivateTab({
      id: unitId,
      kind: 'sheets',
      path: '',
      name,
      url: '',
      token: '',
      sizeBytes: 0,
      untitled: true,
      sourceFormat: 'xlsx',
      dirty: false,
    });
    loadWorkbookIntoHost(unitId, blank);
  }, [addOrActivateTab, loadWorkbookIntoHost, setToastError]);

  const createNewWord = useCallback((): void => {
    setToastError(null);
    untitledWordSeqRef.current += 1;
    const seq = untitledWordSeqRef.current;
    const docId = `word-new-${Date.now()}-${seq}`;
    const name = `未命名文档 ${seq}.docx`;
    const blankAst = createBlankWordAst();
    addOrActivateTab({
      id: docId,
      kind: 'word',
      path: '',
      name,
      url: '',
      token: '',
      sizeBytes: 0,
      untitled: true,
      wordFormat: 'docx',
      dirty: false,
    });
    loadWordIntoHost(docId, '<p></p>', blankAst);
  }, [addOrActivateTab, loadWordIntoHost, setToastError]);

  const openPath = useCallback(
    async (rawPath: string): Promise<void> => {
      if (isSheetPath(rawPath)) {
        setToastError(null);
        // 若同路径表格已打开，直接切过去无需重复解析
        const existing = useShellStore
          .getState()
          .tabs.find((t) => !t.untitled && t.path !== '' && normalizePathKey(t.path) === normalizePathKey(rawPath));
        if (existing !== undefined) {
          setActiveTab(existing.id);
          sheetsHostRef.current?.activateWorkbook(existing.id);
          return;
        }
        const unitId = `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const baseName = rawPath.split(/[\\/]/).pop() ?? rawPath;
        setOpeningSheetName(baseName);
        try {
          const res = await window.kaijuan.jobs.run({
            kind: 'sheets-open',
            jobId: `job-${unitId}`,
            sourcePath: rawPath,
            unitId,
          });
          if (!res.ok || res.kind !== 'sheets-open') {
            const errMsg = res.ok ? '打开表格返回了异常结果' : res.error;
            window.kaijuan.log.write(`打开表格失败 ${rawPath}: ${errMsg}`);
            setToastError(errMsg);
            return;
          }
          const { existed, tab } = addOrActivateTab({
            id: unitId,
            kind: 'sheets',
            path: res.path,
            name: res.name,
            url: '',
            token: '',
            sizeBytes: res.sizeBytes,
            mtimeMs: res.mtimeMs,
            untitled: false,
            sourceFormat: res.sourceFormat,
            csvEncoding: res.csvEncoding,
            unsupportedFeatures: res.unsupportedFeatures,
          });
          if (existed) {
            sheetsHostRef.current?.activateWorkbook(tab.id);
          } else {
            loadWorkbookIntoHost(tab.id, res.workbook);
          }
          setRecent(await window.kaijuan.recent.list());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          window.kaijuan.log.write(`打开表格失败 ${rawPath}: ${msg}`);
          setToastError(`无法打开表格：${msg}`);
        } finally {
          setOpeningSheetName(null);
        }
        return;
      }

      if (isWordPath(rawPath)) {
        setToastError(null);
        const existing = useShellStore
          .getState()
          .tabs.find((t) => !t.untitled && t.path !== '' && normalizePathKey(t.path) === normalizePathKey(rawPath));
        if (existing !== undefined) {
          setActiveTab(existing.id);
          return;
        }
        const docId = `word-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const baseName = rawPath.split(/[\\/]/).pop() ?? rawPath;
        setOpeningSheetName(baseName);
        try {
          const res = await window.kaijuan.jobs.run({
            kind: 'word-open',
            jobId: `job-${docId}`,
            sourcePath: rawPath,
          });
          if (!res.ok || res.kind !== 'word-open') {
            const errMsg = res.ok ? '打开文字文档返回了异常结果' : res.error;
            window.kaijuan.log.write(`打开文字文档失败 ${rawPath}: ${errMsg}`);
            setToastError(errMsg);
            return;
          }
          const { existed, tab } = addOrActivateTab({
            id: docId,
            kind: 'word',
            path: res.path,
            name: res.name,
            url: '',
            token: '',
            sizeBytes: res.sizeBytes,
            mtimeMs: res.mtimeMs,
            untitled: false,
            wordFormat: res.sourceFormat,
            textEncoding: res.textEncoding,
            unsupportedFeatures: res.unsupportedFeatures,
          });
          if (!existed) {
            loadWordIntoHost(tab.id, res.html, res.ast);
          }
          setRecent(await window.kaijuan.recent.list());
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          window.kaijuan.log.write(`打开文字文档失败 ${rawPath}: ${msg}`);
          setToastError(`无法打开文字文档：${msg}`);
        } finally {
          setOpeningSheetName(null);
        }
        return;
      }

      const mod = resolveModuleForPath(rawPath);
      if (mod === undefined) {
        setToastError('暂仅支持打开 PDF（.pdf）、表格（.xlsx / .csv / .tsv）与文字文档（.docx / .md / .txt）。');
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
          mtimeMs: auth.mtimeMs,
          hasSignature: auth.hasSignature,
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
    [addOrActivateTab, documents, loadWordIntoHost, loadWorkbookIntoHost, setActiveTab, setRecent, setToastError],
  );

  const restoreRecoverySnapshot = useCallback(
    async (snap: RecoverySnapshot): Promise<void> => {
      try {
        if (snap.kind === 'word') {
          const restored = await window.kaijuan.recovery.restoreWord(snap.backupPath, snap.originalPath);
          const docId = `word-rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const { existed, tab } = addOrActivateTab({
            id: docId,
            kind: 'word',
            path: snap.originalPath,
            name: snap.name,
            url: '',
            token: '',
            sizeBytes: restored.sizeBytes,
            mtimeMs: restored.mtimeMs,
            untitled: snap.untitled ?? snap.originalPath === '',
            wordFormat: snap.wordFormat ?? 'docx',
            textEncoding: snap.textEncoding,
            dirty: true,
            editDepth: 1,
            savedDepth: -1,
            recoveryDocId: snap.docId,
          });
          if (!existed) {
            loadWordIntoHost(tab.id, restored.html, restored.ast);
          }
          removeRecoveryItem(snap.docId);
          setToastSuccess(`已恢复文字文档「${snap.name}」，请确认内容后按 Ctrl+S 保存。`);
          return;
        }

        if (snap.kind === 'sheets') {
          const restored = await window.kaijuan.recovery.restoreSheet(snap.backupPath, snap.originalPath);
          const unitId = `sheet-rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const { existed, tab } = addOrActivateTab({
            id: unitId,
            kind: 'sheets',
            path: snap.originalPath,
            name: snap.name,
            url: '',
            token: '',
            sizeBytes: restored.sizeBytes,
            mtimeMs: restored.mtimeMs,
            untitled: snap.untitled ?? snap.originalPath === '',
            sourceFormat: snap.sourceFormat ?? 'xlsx',
            csvEncoding: snap.csvEncoding,
            dirty: true,
            editDepth: 1,
            savedDepth: -1,
            recoveryDocId: snap.docId,
          });
          if (existed) {
            sheetsHostRef.current?.activateWorkbook(tab.id);
          } else {
            loadWorkbookIntoHost(tab.id, restored.workbook);
          }
          removeRecoveryItem(snap.docId);
          setToastSuccess(`已恢复表格「${snap.name}」，请确认内容后按 Ctrl+S 保存。`);
          return;
        }

        const auth = await window.kaijuan.recovery.authorize(snap.backupPath, snap.originalPath);
        const { existed, tab } = addOrActivateTab({
          id: auth.token,
          kind: 'pdf',
          path: auth.path,
          name: auth.name,
          url: auth.url,
          token: auth.token,
          sizeBytes: auth.sizeBytes,
          mtimeMs: auth.mtimeMs,
          hasSignature: auth.hasSignature,
          dirty: true,
          structuralDirty: snap.structuralEdit,
          editDepth: 1,
          savedDepth: -1,
          recoveryDocId: snap.docId,
        });
        if (existed) {
          documents.setActive(tab.id);
        } else {
          void documents
            .open({ kind: 'url', url: auth.url, id: tab.id }, { name: auth.name, activate: true })
            .catch(() => {});
        }
        removeRecoveryItem(snap.docId);
        setToastSuccess(`已恢复「${snap.name}」，请确认内容后按 Ctrl+S 保存。`);
      } catch (err) {
        setToastError(`恢复副本失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [addOrActivateTab, documents, loadWordIntoHost, loadWorkbookIntoHost, removeRecoveryItem, setToastError, setToastSuccess],
  );

  const discardRecoverySnapshot = useCallback(
    async (docId: string): Promise<void> => {
      await window.kaijuan.recovery.remove(docId);
      removeRecoveryItem(docId);
    },
    [removeRecoveryItem],
  );

  const openDialog = useCallback(async (): Promise<void> => {
    const picked = await window.kaijuan.dialog.openFile();
    if (picked !== undefined) await openPath(picked);
  }, [openPath]);

  const openSheetPrintDialog = useCallback(
    (tabId: string, mode: SheetPrintDialogMode): void => {
      const tab = useShellStore.getState().tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== 'sheets') return;
      const snapshot = sheetsHostRef.current?.snapshotWorkbook(tab.id);
      if (snapshot === undefined) {
        setToastError('无法读取当前表格内容，请稍后重试。');
        return;
      }
      setSheetPrintState({
        mode,
        sourceName: tab.name,
        sourcePath: tab.path,
        activeSheetId: sheetsHostRef.current?.getActiveSheetId(tab.id),
        workbook: snapshot,
      });
    },
    [setToastError],
  );

  const openHomeSheetToPdf = useCallback(async (): Promise<void> => {
    setToastError(null);
    const picked = await window.kaijuan.dialog.openSheet('选择要转为 PDF 的表格文件');
    if (picked === undefined) return;
    try {
      const unitId = `sheet-topdf-${Date.now()}`;
      const res = await window.kaijuan.jobs.run({
        kind: 'sheets-open',
        jobId: `job-${unitId}`,
        sourcePath: picked,
        unitId,
      });
      if (!res.ok || res.kind !== 'sheets-open') {
        setToastError(res.ok ? '读取表格失败' : res.error);
        return;
      }
      setSheetPrintState({
        mode: 'export-pdf',
        sourceName: res.name,
        sourcePath: res.path,
        activeSheetId: res.workbook.sheetOrder[0],
        workbook: res.workbook,
      });
    } catch (err) {
      setToastError(`读取表格失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [setToastError]);

  const openWordPrintDialog = useCallback(
    (tabId: string, mode: WordPrintDialogMode): void => {
      const tab = useShellStore.getState().tabs.find((t) => t.id === tabId);
      if (!tab || tab.kind !== 'word') return;
      const snap = wordHostRef.current?.snapshotDocument(tab.id);
      if (snap === undefined) {
        setToastError('无法读取当前文字文档内容，请稍后重试。');
        return;
      }
      setWordPrintState({
        mode,
        sourceName: tab.name,
        sourcePath: tab.path,
        snapshot: snap,
      });
    },
    [setToastError],
  );

  const openHomeWordToPdf = useCallback(async (): Promise<void> => {
    setToastError(null);
    const picked = await window.kaijuan.dialog.openWord('选择要转为 PDF 的文字文档');
    if (picked === undefined) return;
    try {
      const res = await window.kaijuan.jobs.run({
        kind: 'word-open',
        jobId: `job-word-topdf-${Date.now()}`,
        sourcePath: picked,
      });
      if (!res.ok || res.kind !== 'word-open') {
        setToastError(res.ok ? '读取文字文档失败' : res.error);
        return;
      }
      setWordPrintState({
        mode: 'export-pdf',
        sourceName: res.name,
        sourcePath: res.path,
        snapshot: { html: res.html, ast: res.ast },
      });
    } catch (err) {
      setToastError(`读取文字文档失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [setToastError]);

  const selectTab = useCallback(
    (id: string): void => {
      setActiveTab(id);
      if (id === 'home') return;
      const target = useShellStore.getState().tabs.find((t) => t.id === id);
      if (target?.kind === 'sheets') {
        sheetsHostRef.current?.activateWorkbook(id);
      } else if (target?.kind === 'pdf') {
        documents.setActive(id);
      }
    },
    [documents, setActiveTab],
  );

  /**
   * 完整保存逻辑（设计 §6）：
   * - 动过页面结构走 rewrite，否则走 incremental（保留原有字节与数字签名）；
   * - 动过页面结构且原文件含数字签名 → 保存前弹窗提醒签名会失效；
   * - 外部修改冲突 → 弹窗选择覆盖/另存为；
   * - 文件被占用（EBUSY/EPERM）→ 弹窗引导另存为；
   * - 保存成功后更新 fileStamp、清脏标并删除崩溃恢复副本。
   */
  const saveTab = useCallback(
    async (tabId: string, options: { saveAs?: boolean } = {}): Promise<boolean> => {
      const tab = useShellStore.getState().tabs.find((t) => t.id === tabId);
      if (tab === undefined) return false;
      setToastError(null);

      // ─── 文字文档保存路径（任务进程序列化 + 原子覆盖/冲突/占用/未支持对象防误覆盖） ───
      if (tab.kind === 'word') {
        let useSaveAs = Boolean(options.saveAs) || Boolean(tab.untitled) || tab.path === '';
        const format: WordSourceFormat = tab.wordFormat ?? 'docx';
        const unsupported = tab.unsupportedFeatures ?? [];
        if (!useSaveAs && unsupported.length > 0) {
          const choice = await askWordUnsupportedChoice(tab.name, unsupported);
          if (choice === 'cancel') return false;
          if (choice === 'save-as') useSaveAs = true;
        }

        const snap = wordHostRef.current?.snapshotDocument(tab.id);
        if (snap === undefined) {
          setToastError('无法读取当前文档内容，请稍后重试。');
          return false;
        }

        const ser = await window.kaijuan.jobs.run({
          kind: 'word-serialize',
          jobId: `wser-${tab.id}-${Date.now()}`,
          html: snap.html,
          baseAst: snap.ast,
          format,
          textEncoding: tab.textEncoding,
        });
        if (!ser.ok || ser.kind !== 'word-serialize') {
          setToastError(`保存文字文档失败：${ser.ok ? '序列化结果异常' : ser.error}`);
          return false;
        }
        const bytes = ser.bytes;
        wordHostRef.current?.updateBaseAst(tab.id, ser.ast);

        const cleanupWordRecovery = async (): Promise<void> => {
          await window.kaijuan.recovery.remove(tab.id).catch(() => {});
          if (tab.recoveryDocId !== undefined && tab.recoveryDocId !== tab.id) {
            await window.kaijuan.recovery.remove(tab.recoveryDocId).catch(() => {});
          }
        };

        const doWordSaveAs = async (): Promise<boolean> => {
          const defaultPath = tab.untitled || tab.path === '' ? tab.name : tab.path;
          const res = await window.kaijuan.files.saveAs({
            bytes,
            defaultPath,
            title: '保存文字文档',
            filters: saveFiltersForWord(format),
          });
          if (!res.ok) {
            if (!('cancelled' in res)) setToastError(`另存为失败：${res.error}`);
            return false;
          }
          markTabSaved(tab.id, {
            path: res.path,
            name: res.name,
            stamp: res.stamp,
            clearUnsupported: true,
            wordFormat: wordFormatFromPath(res.path, format),
          });
          await cleanupWordRecovery();
          setRecent(await window.kaijuan.recent.list());
          setToastSuccess(`已保存到 ${res.name}`);
          return true;
        };

        if (useSaveAs) {
          return doWordSaveAs();
        }

        const expectedStamp =
          tab.mtimeMs !== undefined ? { mtimeMs: tab.mtimeMs, size: tab.sizeBytes } : undefined;
        let res = await window.kaijuan.files.save({
          path: tab.path,
          bytes,
          expectedStamp,
          force: false,
        });

        if (!res.ok && res.reason === 'external-conflict') {
          const choice = await askConflictChoice(tab.name);
          if (choice === 'cancel') return false;
          if (choice === 'save-as') return doWordSaveAs();
          res = await window.kaijuan.files.save({ path: tab.path, bytes, force: true });
        }

        if (!res.ok && res.reason === 'locked') {
          const choice = await askLockedChoice(tab.name);
          if (choice === 'cancel') return false;
          return doWordSaveAs();
        }

        if (!res.ok) {
          const errMsg = 'error' in res ? res.error : res.reason;
          setToastError(`保存失败：${errMsg}`);
          return false;
        }

        markTabSaved(tab.id, {
          path: res.path,
          name: res.name,
          stamp: res.stamp,
          clearUnsupported: true,
          wordFormat: wordFormatFromPath(res.path, format),
        });
        await cleanupWordRecovery();
        setRecent(await window.kaijuan.recent.list());
        setToastSuccess(`已保存「${res.name}」`);
        return true;
      }

      // ─── 表格保存路径（任务进程序列化 + 原子覆盖/冲突/占用/防误覆盖/CSV 丢样式保护） ───
      if (tab.kind === 'sheets') {
        let useSaveAs = Boolean(options.saveAs) || Boolean(tab.untitled) || tab.path === '';
        let format: SheetSourceFormat = tab.sourceFormat ?? 'xlsx';
        const unsupported = tab.unsupportedFeatures ?? [];
        if (!useSaveAs && unsupported.length > 0) {
          const choice = await askSheetsUnsupportedChoice(tab.name, unsupported);
          if (choice === 'cancel') return false;
          if (choice === 'save-as') useSaveAs = true;
        }

        const snapshot = sheetsHostRef.current?.snapshotWorkbook(tab.id);
        if (snapshot === undefined) {
          setToastError('无法读取表格当前内容，请稍后重试。');
          return false;
        }

        // CSV / TSV 存在多工作表、公式、合并或样式时提醒另存为 .xlsx（设计 §5）
        if ((format === 'csv' || format === 'tsv') && !options.saveAs) {
          const loss = inspectCsvLossyContent(snapshot);
          if (loss.lossy) {
            const choice = await askCsvLossChoice(tab.name, loss.reasons);
            if (choice === 'cancel') return false;
            if (choice === 'save-xlsx') {
              format = 'xlsx';
              useSaveAs = true;
            }
          }
        }

        const ser = await window.kaijuan.jobs.run({
          kind: 'sheets-serialize',
          jobId: `ser-${tab.id}-${Date.now()}`,
          workbook: snapshot,
          format,
          csvEncoding: tab.csvEncoding,
        });
        if (!ser.ok || ser.kind !== 'sheets-serialize') {
          setToastError(`保存表格失败：${ser.ok ? '序列化结果异常' : ser.error}`);
          return false;
        }
        const bytes = ser.bytes;

        const cleanupSheetRecovery = async (): Promise<void> => {
          await window.kaijuan.recovery.remove(tab.id).catch(() => {});
          if (tab.recoveryDocId !== undefined && tab.recoveryDocId !== tab.id) {
            await window.kaijuan.recovery.remove(tab.recoveryDocId).catch(() => {});
          }
        };

        const doSheetSaveAs = async (): Promise<boolean> => {
          const rawDefault = tab.untitled || tab.path === '' ? tab.name : tab.path;
          const defaultPath =
            format === 'xlsx' && /\.(csv|tsv)$/i.test(rawDefault)
              ? rawDefault.replace(/\.(csv|tsv)$/i, '.xlsx')
              : rawDefault;
          const res = await window.kaijuan.files.saveAs({
            bytes,
            defaultPath,
            title: '保存表格',
            filters: saveFiltersForSheet(format),
          });
          if (!res.ok) {
            if (!('cancelled' in res)) setToastError(`另存为失败：${res.error}`);
            return false;
          }
          markTabSaved(tab.id, {
            path: res.path,
            name: res.name,
            stamp: res.stamp,
            clearUnsupported: true,
            sourceFormat: sheetFormatFromPath(res.path, format),
          });
          await cleanupSheetRecovery();
          setRecent(await window.kaijuan.recent.list());
          setToastSuccess(`已保存到 ${res.name}`);
          return true;
        };

        if (useSaveAs) {
          return doSheetSaveAs();
        }

        const expectedStamp =
          tab.mtimeMs !== undefined ? { mtimeMs: tab.mtimeMs, size: tab.sizeBytes } : undefined;
        let res = await window.kaijuan.files.save({
          path: tab.path,
          bytes,
          expectedStamp,
          force: false,
        });

        if (!res.ok && res.reason === 'external-conflict') {
          const choice = await askConflictChoice(tab.name);
          if (choice === 'cancel') return false;
          if (choice === 'save-as') return doSheetSaveAs();
          res = await window.kaijuan.files.save({
            path: tab.path,
            bytes,
            force: true,
          });
        }

        if (!res.ok && res.reason === 'locked') {
          const choice = await askLockedChoice(tab.name);
          if (choice === 'cancel') return false;
          return doSheetSaveAs();
        }

        if (!res.ok) {
          const errMsg = 'error' in res ? res.error : res.reason;
          setToastError(`保存失败：${errMsg}`);
          return false;
        }

        markTabSaved(tab.id, {
          path: res.path,
          name: res.name,
          stamp: res.stamp,
          clearUnsupported: true,
          sourceFormat: sheetFormatFromPath(res.path, format),
        });
        await cleanupSheetRecovery();
        setRecent(await window.kaijuan.recent.list());
        setToastSuccess(`已保存「${res.name}」`);
        return true;
      }

      const hasPendingSigs = await sigFlatten.hasPendingSignatures(tab.id).catch(() => false);
      const structural = Boolean(tab.structuralDirty) || hasPendingSigs;
      let useSaveAs = Boolean(options.saveAs);

      if (!useSaveAs && structural && tab.hasSignature) {
        const sigChoice = await askSignatureChoice(tab.name);
        if (sigChoice === 'cancel') return false;
        if (sigChoice === 'save-as') useSaveAs = true;
      }

      if (hasPendingSigs) {
        try {
          await sigFlatten.flattenSignatures(tab.id);
        } catch (err) {
          setToastError(`固定签名图案失败：${err instanceof Error ? err.message : String(err)}`);
          return false;
        }
      }

      let bytes: Uint8Array;
      try {
        bytes = await documents.download(tab.id, { mode: structural ? 'rewrite' : 'incremental' });
      } catch (err) {
        setToastError(`导出文档失败：${err instanceof Error ? err.message : String(err)}`);
        return false;
      }

      const cleanupRecovery = async (): Promise<void> => {
        await window.kaijuan.recovery.remove(tab.id).catch(() => {});
        if (tab.recoveryDocId !== undefined && tab.recoveryDocId !== tab.id) {
          await window.kaijuan.recovery.remove(tab.recoveryDocId).catch(() => {});
        }
      };

      const doSaveAs = async (): Promise<boolean> => {
        const res = await window.kaijuan.files.saveAs({
          bytes,
          defaultPath: tab.path,
          title: '另存为 PDF',
        });
        if (!res.ok) {
          if (!('cancelled' in res)) setToastError(`另存为失败：${res.error}`);
          return false;
        }
        markTabSaved(tab.id, {
          path: res.path,
          name: res.name,
          stamp: res.stamp,
          clearSignature: structural,
        });
        await cleanupRecovery();
        setRecent(await window.kaijuan.recent.list());
        setToastSuccess(`已保存到 ${res.name}`);
        return true;
      };

      if (useSaveAs) {
        return doSaveAs();
      }

      const expectedStamp =
        tab.mtimeMs !== undefined ? { mtimeMs: tab.mtimeMs, size: tab.sizeBytes } : undefined;
      let res = await window.kaijuan.files.save({
        path: tab.path,
        bytes,
        expectedStamp,
        force: false,
      });

      if (!res.ok && res.reason === 'external-conflict') {
        const choice = await askConflictChoice(tab.name);
        if (choice === 'cancel') return false;
        if (choice === 'save-as') return doSaveAs();
        res = await window.kaijuan.files.save({
          path: tab.path,
          bytes,
          force: true,
        });
      }

      if (!res.ok && res.reason === 'locked') {
        const choice = await askLockedChoice(tab.name);
        if (choice === 'cancel') return false;
        return doSaveAs();
      }

      if (!res.ok) {
        const errMsg = 'error' in res ? res.error : res.reason;
        setToastError(`保存失败：${errMsg}`);
        return false;
      }

      markTabSaved(tab.id, {
        path: res.path,
        name: res.name,
        stamp: res.stamp,
        clearSignature: structural,
      });
      await cleanupRecovery();
      setRecent(await window.kaijuan.recent.list());
      setToastSuccess(`已保存「${res.name}」`);
      return true;
    },
    [
      askConflictChoice,
      askCsvLossChoice,
      askLockedChoice,
      askSheetsUnsupportedChoice,
      askSignatureChoice,
      askWordUnsupportedChoice,
      documents,
      markTabSaved,
      setRecent,
      setToastError,
      setToastSuccess,
      sigFlatten,
    ],
  );

  /** 将水印/页码等写入后的新字节实时回载到当前标签并标脏（不改磁盘，待用户 Ctrl+S 保存）。 */
  const replaceDocumentBytes = useCallback(
    async (tabId: string, bytes: Uint8Array, options?: { structural?: boolean }): Promise<void> => {
      const tab = useShellStore.getState().tabs.find((t) => t.id === tabId);
      if (tab === undefined) return;
      await documents.close(tab.id);
      await documents.open({ kind: 'bytes', bytes, id: tab.id }, { name: tab.name, activate: true });
      markTabEdited(tab.id, { structural: options?.structural ?? true, hardDirty: true });
    },
    [documents, markTabEdited],
  );

  const closeTabImmediate = useCallback(
    (id: string): void => {
      const removed = removeTab(id);
      if (removed === undefined) return;
      if (removed.kind === 'sheets') {
        sheetsHostRef.current?.disposeWorkbook(removed.id);
        void window.kaijuan.recovery.remove(removed.id).catch(() => {});
        if (removed.recoveryDocId !== undefined && removed.recoveryDocId !== removed.id) {
          void window.kaijuan.recovery.remove(removed.recoveryDocId).catch(() => {});
        }
      } else if (removed.kind === 'word') {
        wordHostRef.current?.disposeDocument(removed.id);
        void window.kaijuan.recovery.remove(removed.id).catch(() => {});
        if (removed.recoveryDocId !== undefined && removed.recoveryDocId !== removed.id) {
          void window.kaijuan.recovery.remove(removed.recoveryDocId).catch(() => {});
        }
      } else {
        void documents.close(removed.id).catch(() => {});
        window.kaijuan.files.revoke(removed.token);
        void window.kaijuan.recovery.remove(removed.id).catch(() => {});
        if (removed.recoveryDocId !== undefined && removed.recoveryDocId !== removed.id) {
          void window.kaijuan.recovery.remove(removed.recoveryDocId).catch(() => {});
        }
      }
      const nextActiveId = useShellStore.getState().activeTabId;
      if (nextActiveId !== 'home') {
        const nextTab = useShellStore.getState().tabs.find((t) => t.id === nextActiveId);
        if (nextTab?.kind === 'sheets') {
          sheetsHostRef.current?.activateWorkbook(nextActiveId);
        } else if (nextTab?.kind === 'pdf') {
          documents.setActive(nextActiveId);
        }
      }
    },
    [documents, removeTab],
  );

  const requestCloseTab = useCallback(
    async (id: string): Promise<void> => {
      const tab = useShellStore.getState().tabs.find((t) => t.id === id);
      if (tab === undefined) return;
      if (!tab.dirty) {
        closeTabImmediate(id);
        return;
      }
      const choice = await askCloseTabChoice(tab.name);
      if (choice === 'cancel') return;
      if (choice === 'discard') {
        closeTabImmediate(id);
        return;
      }
      const saved = await saveTab(id);
      if (saved) closeTabImmediate(id);
    },
    [askCloseTabChoice, closeTabImmediate, saveTab],
  );

  // 拦截窗口关闭请求（设计 §6：无未保存改动直接退出；有多份未保存时弹多文档确认清单）
  useEffect(() => {
    return window.kaijuan.window.onCloseRequest(() => {
      const dirtyTabs = useShellStore.getState().tabs.filter((t) => t.dirty);
      if (dirtyTabs.length === 0) {
        window.kaijuan.window.forceClose();
        return;
      }
      setQuitState({
        dirtyTabs,
        busy: false,
        onCancel: () => setQuitState(null),
        onDiscardAll: () => {
          void (async () => {
            const allTabs = useShellStore.getState().tabs;
            for (const t of allTabs) {
              await window.kaijuan.recovery.remove(t.id).catch(() => {});
              if (t.recoveryDocId !== undefined) {
                await window.kaijuan.recovery.remove(t.recoveryDocId).catch(() => {});
              }
            }
            window.kaijuan.window.forceClose();
          })();
        },
        onSaveSelected: (selectedIds) => {
          setQuitState((prev) => (prev === null ? null : { ...prev, busy: true }));
          void (async () => {
            const selectedSet = new Set(selectedIds);
            for (const tab of dirtyTabs) {
              if (selectedSet.has(tab.id)) {
                const ok = await saveTab(tab.id);
                if (!ok) {
                  setQuitState((prev) => (prev === null ? null : { ...prev, busy: false }));
                  return;
                }
              } else {
                await window.kaijuan.recovery.remove(tab.id).catch(() => {});
                if (tab.recoveryDocId !== undefined) {
                  await window.kaijuan.recovery.remove(tab.recoveryDocId).catch(() => {});
                }
              }
            }
            window.kaijuan.window.forceClose();
          })();
        },
      });
    });
  }, [saveTab]);

  // 崩溃恢复定时备份（设计 §6 & 第二期 §5：每 3 分钟把所有未保存的 PDF 与表格写入 userData/recovery/）
  useEffect(() => {
    const timer = setInterval(() => {
      const dirtyTabs = useShellStore.getState().tabs.filter((t) => t.dirty);
      if (dirtyTabs.length === 0) return;
      void (async () => {
        for (const tab of dirtyTabs) {
          try {
            if (tab.kind === 'sheets') {
              const snapshot = sheetsHostRef.current?.snapshotWorkbook(tab.id);
              if (snapshot === undefined) continue;
              await window.kaijuan.recovery.saveSheet({
                meta: {
                  docId: tab.id,
                  kind: 'sheets',
                  originalPath: tab.path,
                  name: tab.name,
                  savedAt: Date.now(),
                  structuralEdit: false,
                  untitled: tab.untitled,
                  sourceFormat: tab.sourceFormat,
                  csvEncoding: tab.csvEncoding,
                },
                workbook: snapshot,
              });
            } else if (tab.kind === 'word') {
              const snap = wordHostRef.current?.snapshotDocument(tab.id);
              if (snap === undefined) continue;
              await window.kaijuan.recovery.saveWord({
                meta: {
                  docId: tab.id,
                  kind: 'word',
                  originalPath: tab.path,
                  name: tab.name,
                  savedAt: Date.now(),
                  structuralEdit: false,
                  untitled: tab.untitled,
                  wordFormat: tab.wordFormat,
                  textEncoding: tab.textEncoding,
                },
                html: snap.html,
                ast: snap.ast,
              });
            } else if (tab.kind === 'pdf') {
              const bytes = await documents.download(tab.id, {
                mode: tab.structuralDirty ? 'rewrite' : 'incremental',
              });
              await window.kaijuan.recovery.save({
                meta: {
                  docId: tab.id,
                  kind: 'pdf',
                  originalPath: tab.path,
                  name: tab.name,
                  savedAt: Date.now(),
                  structuralEdit: Boolean(tab.structuralDirty),
                },
                bytes,
              });
            }
          } catch {
            // 后台自动备份失败不打断用户
          }
        }
      })();
    }, RECOVERY_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [documents]);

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

  // 全局快捷键：Ctrl+O / Ctrl+N / Ctrl+S / Ctrl+Shift+S / Ctrl+W；PDF 专属快捷键仅在 PDF 标签激活时拦截
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'o') {
        e.preventDefault();
        void openDialog();
        return;
      }
      if (key === 'n') {
        e.preventDefault();
        createNewSheet();
        return;
      }
      const state = useShellStore.getState();
      const curTabId = state.activeTabId;
      if (curTabId === 'home') return;
      const curTab = state.tabs.find((t) => t.id === curTabId);
      if (key === 's') {
        e.preventDefault();
        void saveTab(curTabId, { saveAs: e.shiftKey });
        return;
      }
      if (key === 'w') {
        e.preventDefault();
        void requestCloseTab(curTabId);
        return;
      }
      if (key === 'p' && curTab?.kind === 'sheets') {
        e.preventDefault();
        openSheetPrintDialog(curTabId, 'print');
        return;
      }
      if (curTab?.kind === 'word') {
        if (key === 'f') {
          e.preventDefault();
          wordHostRef.current?.openFind(false);
        } else if (key === 'h') {
          e.preventDefault();
          wordHostRef.current?.openFind(true);
        } else if (key === 'p') {
          e.preventDefault();
          openWordPrintDialog(curTabId, 'print');
        }
        return;
      }
      // 表格标签的 Ctrl+Z/Y/F 等交由 Univer 原生处理，避免外壳抢占快捷键
      if (curTab?.kind !== 'pdf') return;
      if (key === 'z' && !isEditableFocus(e.target)) {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if (key === 'y' && !isEditableFocus(e.target)) {
        e.preventDefault();
        history.redo();
      } else if (key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (key === 'p') {
        e.preventDefault();
        setPrintOpen(true);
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
  }, [
    createNewSheet,
    history,
    openDialog,
    openSheetPrintDialog,
    openWordPrintDialog,
    requestCloseTab,
    saveTab,
    setPrintOpen,
    setSearchOpen,
    stage,
  ]);

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const isSheetActive = activeTab?.kind === 'sheets';
  const isWordActive = activeTab?.kind === 'word';
  const activeModule =
    activeTab === undefined || activeTab.kind !== 'pdf' ? undefined : resolveModuleForPath(activeTab.path);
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
      <TitleBar
        onSelectTab={selectTab}
        onCloseTab={(id) => void requestCloseTab(id)}
        onNewSheet={createNewSheet}
        onNewWord={createNewWord}
      />

      {activeModule !== undefined && activeTab !== undefined && !isSheetActive && !isWordActive && (
        <Ribbon
          module={activeModule}
          onOpenFile={() => void openDialog()}
          onSave={() => void saveTab(activeTab.id)}
          onSaveAs={() => void saveTab(activeTab.id, { saveAs: true })}
        />
      )}

      {/* 崩溃恢复横幅 */}
      {recoveryList.length > 0 && (
        <div
          data-testid="recovery-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900"
        >
          <span>检测到上次异常退出前有 {recoveryList.length} 份未保存的文档副本：</span>
          <div className="flex flex-wrap items-center gap-2">
            {recoveryList.map((snap) => (
              <span
                key={snap.docId}
                className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-white px-2 py-0.5"
              >
                <span className="max-w-40 truncate font-medium">{snap.name}</span>
                <button
                  type="button"
                  onClick={() => void restoreRecoverySnapshot(snap)}
                  className="font-medium text-blue-700 hover:underline"
                >
                  恢复
                </button>
                <button
                  type="button"
                  onClick={() => void discardRecoverySnapshot(snap.docId)}
                  className="text-zinc-400 hover:text-red-600"
                >
                  丢弃
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 8 标签 / 大文件温和提示条 */}
      {noticeBanner !== null && (
        <div className="flex shrink-0 items-center justify-between border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-xs text-amber-800">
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
        <div className="flex shrink-0 items-center justify-between border-b border-red-200 bg-red-50 px-4 py-1.5 text-xs text-red-700">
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

      {/* 大文件后台解析加载提示条 */}
      {openingSheetName !== null && (
        <div
          data-testid="sheets-loading-banner"
          className="flex shrink-0 items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs text-emerald-800"
        >
          <span>正在解析文档「{openingSheetName}」，请稍候…</span>
        </div>
      )}

      {/* 操作成功提示条 */}
      {toastSuccess !== null && (
        <div
          data-testid="toast-success"
          className="flex shrink-0 items-center justify-between border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-xs text-emerald-800"
        >
          <span>{toastSuccess}</span>
          <button
            type="button"
            onClick={() => setToastSuccess(null)}
            className="rounded px-2 py-0.5 text-emerald-700 hover:bg-emerald-100"
          >
            关闭
          </button>
        </div>
      )}

      <main className="relative min-h-0 flex-1 overflow-hidden">
        {sheetsMounted && (
          <Suspense
            fallback={
              isSheetActive ? (
                <div className="flex h-full items-center justify-center bg-white text-sm text-zinc-500">
                  正在加载表格引擎…
                </div>
              ) : null
            }
          >
            <LazySheetsHost
              ref={sheetsHostRef}
              visible={isSheetActive}
              activeTab={isSheetActive ? activeTab : undefined}
              onReady={flushPendingSheets}
              onEdited={(unitId) => markTabEdited(unitId)}
              onHistoryStep={(unitId, dir) => stepTabHistory(unitId, dir)}
              onOpenFile={() => void openDialog()}
              onNewSheet={createNewSheet}
              onSave={() => {
                if (activeTab !== undefined) void saveTab(activeTab.id);
              }}
              onSaveAs={() => {
                if (activeTab !== undefined) void saveTab(activeTab.id, { saveAs: true });
              }}
              onExportCsv={() => {
                if (activeTab === undefined) return;
                const snapshot = sheetsHostRef.current?.snapshotWorkbook(activeTab.id);
                if (snapshot === undefined) {
                  setToastError('无法读取当前表格内容，请稍后重试。');
                  return;
                }
                setExportCsvState({
                  sourceName: activeTab.name,
                  sourcePath: activeTab.path,
                  workbook: snapshot,
                });
              }}
              onExportPdf={() => {
                if (activeTab !== undefined) openSheetPrintDialog(activeTab.id, 'export-pdf');
              }}
              onPrint={() => {
                if (activeTab !== undefined) openSheetPrintDialog(activeTab.id, 'print');
              }}
            />
          </Suspense>
        )}

        {wordMounted && (
          <Suspense
            fallback={
              isWordActive ? (
                <div className="flex h-full items-center justify-center bg-zinc-100 text-sm text-zinc-500">
                  正在加载文字编辑器…
                </div>
              ) : null
            }
          >
            <LazyWordHost
              ref={wordHostRef}
              visible={isWordActive}
              activeTab={isWordActive ? activeTab : undefined}
              onReady={flushPendingWords}
              onDirtyChange={(docId, dirty) => setTabDirty(docId, dirty)}
              onOpenFile={() => void openDialog()}
              onNewWord={createNewWord}
              onSave={() => {
                if (activeTab !== undefined) void saveTab(activeTab.id);
              }}
              onSaveAs={() => {
                if (activeTab !== undefined) void saveTab(activeTab.id, { saveAs: true });
              }}
              onExportText={() => {
                if (activeTab === undefined) return;
                const snap = wordHostRef.current?.snapshotDocument(activeTab.id);
                if (snap === undefined) {
                  setToastError('无法读取当前文档内容，请稍后重试。');
                  return;
                }
                setExportWordTextState({
                  sourceName: activeTab.name,
                  sourcePath: activeTab.path,
                  snapshot: snap,
                });
              }}
              onExportPdf={() => {
                if (activeTab !== undefined) openWordPrintDialog(activeTab.id, 'export-pdf');
              }}
              onPrint={() => {
                if (activeTab !== undefined) openWordPrintDialog(activeTab.id, 'print');
              }}
              onError={(msg) => setToastError(msg)}
            />
          </Suspense>
        )}

        {!isSheetActive && !isWordActive && (
          activeTab === undefined || ActiveDocView === undefined ? (
            <HomePage
              onOpenDialog={() => void openDialog()}
              onNewSheet={createNewSheet}
              onNewWord={createNewWord}
              onSheetToPdf={() => void openHomeSheetToPdf()}
              onWordToPdf={() => void openHomeWordToPdf()}
              onOpenPath={(p) => void openPath(p)}
              onRemoveRecent={(p) => void window.kaijuan.recent.remove(p).then(setRecent)}
              onClearMissingRecent={() => void window.kaijuan.recent.clearMissing().then(setRecent)}
            />
          ) : (
            <ActiveDocView
              key={activeTab.id}
              docId={activeTab.id}
              path={activeTab.path}
              onOpenPath={(p) => void openPath(p)}
              onReplaceDocumentBytes={(bytes, opts) => replaceDocumentBytes(activeTab.id, bytes, opts)}
            />
          )
        )}

        {dragOver && (
          <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed border-blue-500 bg-blue-50/70 text-sm font-medium text-blue-700">
            松开鼠标以打开 PDF、表格或文字文档
          </div>
        )}
      </main>

      {!isSheetActive && !isWordActive && <StatusBar module={activeModule} />}
      <AboutDialog />
      <MergeDialog onOpenPath={(p) => void openPath(p)} />
      <ImagesToPdfDialog onOpenPath={(p) => void openPath(p)} />
      <CompressDialog onOpenPath={(p) => void openPath(p)} />
      <SaveChoiceDialog dialog={saveDialog} />
      <QuitChecklistDialog state={quitState} />
      <ExportCsvDialog
        open={exportCsvState !== null}
        sourceName={exportCsvState?.sourceName ?? ''}
        sourcePath={exportCsvState?.sourcePath ?? ''}
        workbook={exportCsvState?.workbook ?? null}
        onClose={() => setExportCsvState(null)}
        onExported={(_savedPath, savedName) => setToastSuccess(`已导出「${savedName}」`)}
        onError={(msg) => setToastError(msg)}
      />
      <ExportTextDialog
        open={exportWordTextState !== null}
        sourceName={exportWordTextState?.sourceName ?? ''}
        sourcePath={exportWordTextState?.sourcePath ?? ''}
        snapshot={exportWordTextState?.snapshot ?? null}
        onClose={() => setExportWordTextState(null)}
        onExported={(_savedPath, savedName) => setToastSuccess(`已导出「${savedName}」`)}
        onError={(msg) => setToastError(msg)}
      />
      <PrintExportPdfDialog
        open={sheetPrintState !== null}
        mode={sheetPrintState?.mode ?? 'export-pdf'}
        sourceName={sheetPrintState?.sourceName ?? ''}
        sourcePath={sheetPrintState?.sourcePath ?? ''}
        activeSheetId={sheetPrintState?.activeSheetId}
        workbook={sheetPrintState?.workbook ?? null}
        onClose={() => setSheetPrintState(null)}
        onOpenPath={(p) => void openPath(p)}
        onPrinted={(msg) => setToastSuccess(msg)}
        onError={(msg) => setToastError(msg)}
      />
      <WordPrintExportPdfDialog
        open={wordPrintState !== null}
        mode={wordPrintState?.mode ?? 'export-pdf'}
        sourceName={wordPrintState?.sourceName ?? ''}
        sourcePath={wordPrintState?.sourcePath ?? ''}
        snapshot={wordPrintState?.snapshot ?? null}
        onClose={() => setWordPrintState(null)}
        onOpenPath={(p) => void openPath(p)}
        onPrinted={(msg) => setToastSuccess(msg)}
        onError={(msg) => setToastError(msg)}
      />
    </div>
  );
}

export function App(): React.JSX.Element {
  const setAppInfo = useShellStore((s) => s.setAppInfo);
  const setUpdaterStatus = useShellStore((s) => s.setUpdaterStatus);
  const setRecent = useShellStore((s) => s.setRecent);
  const setRecoveryList = useShellStore((s) => s.setRecoveryList);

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
        const [info, recent, recoveries] = await Promise.all([
          window.kaijuan.app.info(),
          window.kaijuan.recent.list(),
          window.kaijuan.recovery.list(),
        ]);
        if (cancelled) return;
        setAppInfo(info);
        setRecent(recent);
        setRecoveryList(recoveries);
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
  }, [setAppInfo, setRecent, setRecoveryList, setUpdaterStatus]);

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
