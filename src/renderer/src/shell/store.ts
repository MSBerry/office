// 外壳状态（zustand）：只存标签列表、文件级保存/脏标元数据、最近文件、应用信息、更新状态与弹窗开关。
// ⚠️ 硬约定（spec §4.4）：文档阅读状态（当前页、缩放、视图模式、搜索命中）绝不抄进这里，
// 一律在功能区和状态栏里直接读 EmbedPDF 自己的 hooks。
import { create } from 'zustand';
import type { AppInfo, FileStamp, RecentItem, RecoverySnapshot, UpdaterStatus } from '@shared/ipc.ts';
import type { SheetSourceFormat } from '@shared/sheets.ts';
import type { WordSourceFormat } from '@shared/word.ts';
import {
  memoryNoticeForTabs,
  nextActiveAfterClose,
  normalizePathKey,
  reorderTabs,
  type TabItem,
} from './tabs.ts';

export type SidebarPanel = 'thumbnails' | 'outline' | null;

export interface ShellState {
  tabs: TabItem[];
  activeTabId: string; // 'home' 或某个 TabItem.id（同时也是 EmbedPDF 的 documentId）
  recent: RecentItem[];
  appInfo?: AppInfo;
  updaterStatus: UpdaterStatus;
  sidebarPanel: SidebarPanel;
  annotationsPanelOpen: boolean;
  searchOpen: boolean;
  printOpen: boolean;
  splitOpen: boolean;
  mergeOpen: boolean;
  signatureOpen: boolean;
  watermarkOpen: boolean;
  pageNumberOpen: boolean;
  pdfToImagesOpen: boolean;
  imagesToPdfOpen: boolean;
  /** null 关闭；'batch' 首页批量压缩；文件路径字符串表示压缩当前文档。 */
  compressTarget: string | null;
  protectDialogMode: 'encrypt' | 'decrypt' | null;
  ocrOpen: boolean;
  aboutOpen: boolean;
  noticeBanner: string | null;
  toastError: string | null;
  toastSuccess: string | null;
  recoveryList: RecoverySnapshot[];

  setAppInfo(info: AppInfo): void;
  setUpdaterStatus(status: UpdaterStatus): void;
  setRecent(items: RecentItem[]): void;
  setActiveTab(id: string): void;
  addOrActivateTab(tab: TabItem): { existed: boolean; tab: TabItem };
  removeTab(id: string): TabItem | undefined;
  reorderTabs(fromId: string, toId: string): void;
  markTabEdited(id: string, options?: { structural?: boolean; hardDirty?: boolean }): void;
  setTabDirty(id: string, dirty: boolean): void;
  stepTabHistory(id: string, direction: 'undo' | 'redo'): void;
  markTabSaved(
    id: string,
    updates: {
      path: string;
      name: string;
      stamp: FileStamp;
      clearSignature?: boolean;
      clearUnsupported?: boolean;
      sourceFormat?: SheetSourceFormat;
      wordFormat?: WordSourceFormat;
    },
  ): void;
  setSidebarPanel(panel: SidebarPanel): void;
  toggleSidebarPanel(panel: 'thumbnails' | 'outline'): void;
  setAnnotationsPanelOpen(open: boolean): void;
  toggleAnnotationsPanel(): void;
  setSearchOpen(open: boolean): void;
  setPrintOpen(open: boolean): void;
  setSplitOpen(open: boolean): void;
  setMergeOpen(open: boolean): void;
  setSignatureOpen(open: boolean): void;
  setWatermarkOpen(open: boolean): void;
  setPageNumberOpen(open: boolean): void;
  setPdfToImagesOpen(open: boolean): void;
  setImagesToPdfOpen(open: boolean): void;
  setCompressTarget(target: string | null): void;
  setProtectDialogMode(mode: 'encrypt' | 'decrypt' | null): void;
  setOcrOpen(open: boolean): void;
  setAboutOpen(open: boolean): void;
  dismissNotice(): void;
  setToastError(message: string | null): void;
  setToastSuccess(message: string | null): void;
  setRecoveryList(list: RecoverySnapshot[]): void;
  removeRecoveryItem(docId: string): void;
}

export const useShellStore = create<ShellState>((set, get) => ({
  tabs: [],
  activeTabId: 'home',
  recent: [],
  appInfo: undefined,
  updaterStatus: { kind: 'idle' },
  sidebarPanel: 'thumbnails',
  annotationsPanelOpen: false,
  searchOpen: false,
  printOpen: false,
  splitOpen: false,
  mergeOpen: false,
  signatureOpen: false,
  watermarkOpen: false,
  pageNumberOpen: false,
  pdfToImagesOpen: false,
  imagesToPdfOpen: false,
  compressTarget: null,
  protectDialogMode: null,
  ocrOpen: false,
  aboutOpen: false,
  noticeBanner: null,
  toastError: null,
  toastSuccess: null,
  recoveryList: [],

  setAppInfo: (appInfo) => set({ appInfo }),
  setUpdaterStatus: (updaterStatus) => set({ updaterStatus }),
  setRecent: (recent) => set({ recent }),
  setActiveTab: (activeTabId) => set({ activeTabId, searchOpen: false }),

  addOrActivateTab: (tab) => {
    const state = get();
    if (!tab.untitled && tab.path !== '') {
      const key = normalizePathKey(tab.path);
      const existing = state.tabs.find((t) => !t.untitled && t.path !== '' && normalizePathKey(t.path) === key);
      if (existing !== undefined) {
        set({ activeTabId: existing.id, searchOpen: false });
        return { existed: true, tab: existing };
      }
    }
    const normalized: TabItem = {
      ...tab,
      dirty: tab.dirty ?? false,
      structuralDirty: tab.structuralDirty ?? false,
      editDepth: tab.editDepth ?? 0,
      savedDepth: tab.savedDepth ?? 0,
    };
    const nextTabs = [...state.tabs, normalized];
    set({
      tabs: nextTabs,
      activeTabId: normalized.id,
      searchOpen: false,
      noticeBanner: memoryNoticeForTabs(nextTabs),
    });
    return { existed: false, tab: normalized };
  },

  removeTab: (id) => {
    const state = get();
    const removed = state.tabs.find((t) => t.id === id);
    if (removed === undefined) return undefined;
    const nextActive = nextActiveAfterClose(state.tabs, id, state.activeTabId);
    const nextTabs = state.tabs.filter((t) => t.id !== id);
    set({
      tabs: nextTabs,
      activeTabId: nextActive,
      searchOpen: nextActive === 'home' ? false : state.searchOpen,
      noticeBanner: memoryNoticeForTabs(nextTabs),
    });
    return removed;
  },

  reorderTabs: (fromId, toId) =>
    set((state) => ({ tabs: reorderTabs(state.tabs, fromId, toId) })),

  markTabEdited: (id, options) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id) return tab;
        const curDepth = tab.editDepth ?? 0;
        const savedDepth = tab.savedDepth ?? 0;
        // 若先撤销到保存点之前再做新编辑，原来的保存点分支已不可达，置为 -1 保证始终标记未保存
        const nextSaved = options?.hardDirty ? -1 : curDepth < savedDepth ? -1 : savedDepth;
        const nextDepth = curDepth + 1;
        return {
          ...tab,
          dirty: true,
          structuralDirty: (tab.structuralDirty ?? false) || (options?.structural ?? false),
          editDepth: nextDepth,
          savedDepth: nextSaved,
        };
      }),
    })),

  setTabDirty: (id, dirty) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id) return tab;
        const nextDirty = tab.recoveryDocId !== undefined ? true : dirty;
        if (Boolean(tab.dirty) === nextDirty) return tab;
        return {
          ...tab,
          dirty: nextDirty,
        };
      }),
    })),

  stepTabHistory: (id, direction) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id) return tab;
        const curDepth = tab.editDepth ?? 0;
        const savedDepth = tab.savedDepth ?? 0;
        const nextDepth = direction === 'undo' ? Math.max(0, curDepth - 1) : curDepth + 1;
        const isClean = tab.recoveryDocId === undefined && savedDepth >= 0 && nextDepth === savedDepth;
        return {
          ...tab,
          editDepth: nextDepth,
          dirty: !isClean,
          structuralDirty: isClean ? false : (tab.structuralDirty ?? false),
        };
      }),
    })),

  markTabSaved: (id, updates) =>
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== id) return tab;
        const depth = tab.editDepth ?? 0;
        return {
          ...tab,
          path: updates.path,
          name: updates.name,
          sizeBytes: updates.stamp.size,
          mtimeMs: updates.stamp.mtimeMs,
          untitled: false,
          sourceFormat: updates.sourceFormat ?? tab.sourceFormat,
          wordFormat: updates.wordFormat ?? tab.wordFormat,
          hasSignature: updates.clearSignature ? false : tab.hasSignature,
          unsupportedFeatures: updates.clearUnsupported ? [] : tab.unsupportedFeatures,
          dirty: false,
          structuralDirty: false,
          savedDepth: depth,
          recoveryDocId: undefined,
        };
      }),
    })),

  setSidebarPanel: (sidebarPanel) => set({ sidebarPanel }),
  toggleSidebarPanel: (panel) =>
    set((state) => ({ sidebarPanel: state.sidebarPanel === panel ? null : panel })),
  setAnnotationsPanelOpen: (annotationsPanelOpen) => set({ annotationsPanelOpen }),
  toggleAnnotationsPanel: () =>
    set((state) => ({ annotationsPanelOpen: !state.annotationsPanelOpen })),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setPrintOpen: (printOpen) => set({ printOpen }),
  setSplitOpen: (splitOpen) => set({ splitOpen }),
  setMergeOpen: (mergeOpen) => set({ mergeOpen }),
  setSignatureOpen: (signatureOpen) => set({ signatureOpen }),
  setWatermarkOpen: (watermarkOpen) => set({ watermarkOpen }),
  setPageNumberOpen: (pageNumberOpen) => set({ pageNumberOpen }),
  setPdfToImagesOpen: (pdfToImagesOpen) => set({ pdfToImagesOpen }),
  setImagesToPdfOpen: (imagesToPdfOpen) => set({ imagesToPdfOpen }),
  setCompressTarget: (compressTarget) => set({ compressTarget }),
  setProtectDialogMode: (protectDialogMode) => set({ protectDialogMode }),
  setOcrOpen: (ocrOpen) => set({ ocrOpen }),
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
  dismissNotice: () => set({ noticeBanner: null }),
  setToastError: (toastError) => set({ toastError }),
  setToastSuccess: (toastSuccess) => set({ toastSuccess }),
  setRecoveryList: (recoveryList) => set({ recoveryList }),
  removeRecoveryItem: (docId) =>
    set((state) => ({ recoveryList: state.recoveryList.filter((item) => item.docId !== docId) })),
}));
