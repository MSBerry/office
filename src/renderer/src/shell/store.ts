// 外壳状态（zustand）：只存标签列表、当前激活标签、最近文件、应用信息、更新状态与弹窗开关。
// ⚠️ 硬约定（spec §4.4）：文档状态（当前页、缩放、视图模式、搜索命中）绝不抄进这里，
// 一律在功能区和状态栏里直接读 EmbedPDF 自己的 hooks。
import { create } from 'zustand';
import type { AppInfo, RecentItem, UpdaterStatus } from '@shared/ipc.ts';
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
  searchOpen: boolean;
  printOpen: boolean;
  aboutOpen: boolean;
  noticeBanner: string | null;
  toastError: string | null;

  setAppInfo(info: AppInfo): void;
  setUpdaterStatus(status: UpdaterStatus): void;
  setRecent(items: RecentItem[]): void;
  setActiveTab(id: string): void;
  addOrActivateTab(tab: TabItem): { existed: boolean; tab: TabItem };
  removeTab(id: string): TabItem | undefined;
  reorderTabs(fromId: string, toId: string): void;
  setSidebarPanel(panel: SidebarPanel): void;
  toggleSidebarPanel(panel: 'thumbnails' | 'outline'): void;
  setSearchOpen(open: boolean): void;
  setPrintOpen(open: boolean): void;
  setAboutOpen(open: boolean): void;
  dismissNotice(): void;
  setToastError(message: string | null): void;
}

export const useShellStore = create<ShellState>((set, get) => ({
  tabs: [],
  activeTabId: 'home',
  recent: [],
  appInfo: undefined,
  updaterStatus: { kind: 'idle' },
  sidebarPanel: 'thumbnails',
  searchOpen: false,
  printOpen: false,
  aboutOpen: false,
  noticeBanner: null,
  toastError: null,

  setAppInfo: (appInfo) => set({ appInfo }),
  setUpdaterStatus: (updaterStatus) => set({ updaterStatus }),
  setRecent: (recent) => set({ recent }),
  setActiveTab: (activeTabId) => set({ activeTabId, searchOpen: false }),

  addOrActivateTab: (tab) => {
    const state = get();
    const key = normalizePathKey(tab.path);
    const existing = state.tabs.find((t) => normalizePathKey(t.path) === key);
    if (existing !== undefined) {
      set({ activeTabId: existing.id, searchOpen: false });
      return { existed: true, tab: existing };
    }
    const nextTabs = [...state.tabs, tab];
    set({
      tabs: nextTabs,
      activeTabId: tab.id,
      searchOpen: false,
      noticeBanner: memoryNoticeForTabs(nextTabs),
    });
    return { existed: false, tab };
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

  setSidebarPanel: (sidebarPanel) => set({ sidebarPanel }),
  toggleSidebarPanel: (panel) =>
    set((state) => ({ sidebarPanel: state.sidebarPanel === panel ? null : panel })),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  setPrintOpen: (printOpen) => set({ printOpen }),
  setAboutOpen: (aboutOpen) => set({ aboutOpen }),
  dismissNotice: () => set({ noticeBanner: null }),
  setToastError: (toastError) => set({ toastError }),
}));
