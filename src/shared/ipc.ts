// 主进程与渲染进程之间的全部约定。通道名只在这里出现，别在各处写字面量。
import type { JobRequest, JobResult } from './jobs.ts';

export const CH = {
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximizeToggle',
  windowClose: 'window:close',
  windowState: 'window:state',
  appInfo: 'app:info',
  appNotices: 'app:notices',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  dialogOpenFile: 'dialog:openFile',
  fileAuthorize: 'file:authorize',
  fileRevoke: 'file:revoke',
  recentList: 'recent:list',
  recentRemove: 'recent:remove',
  recentClearMissing: 'recent:clearMissing',
  printImages: 'print:images',
  logWrite: 'log:write',
  logRevealFolder: 'log:revealFolder',
  shellOpenPath: 'shell:openPath',
  jobsRun: 'jobs:run',
  openFile: 'open-file',
} as const;

export interface WindowState {
  maximized: boolean;
}

export interface AppInfo {
  version: string;
  prerelease: boolean;
  userData: string;
  logDir: string;
  packaged: boolean;
  /** 预授权的思源黑体（Noto Sans SC）回退字体 URL，渲染进程启动 PDF 引擎时必配。 */
  fontUrl: string;
}

export type UpdaterStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'none' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string };

/** file:authorize 的结果。url 就是渲染进程可以直接 fetch 的那个地址。 */
export interface AuthorizedFile {
  url: string;
  token: string;
  path: string;
  name: string;
  sizeBytes: number;
}

export interface RecentItem {
  path: string;
  openedAt: number;
  missing: boolean;
}

export interface PrintPageImage {
  dataUrl: string;
  widthPt: number;
  heightPt: number;
}

export interface PrintImagesRequest {
  title: string;
  pages: PrintPageImage[];
}

export interface PrintResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface KaijuanApi {
  window: {
    minimize(): void;
    maximizeToggle(): void;
    close(): void;
    onState(cb: (state: WindowState) => void): () => void;
  };
  app: {
    info(): Promise<AppInfo>;
    notices(): Promise<string>;
  };
  updater: {
    check(): Promise<void>;
    install(): void;
    onStatus(cb: (status: UpdaterStatus) => void): () => void;
  };
  dialog: {
    openFile(): Promise<string | undefined>;
  };
  files: {
    authorize(path: string): Promise<AuthorizedFile>;
    revoke(token: string): void;
    pathForFile(file: File): string;
  };
  recent: {
    list(): Promise<RecentItem[]>;
    remove(path: string): Promise<RecentItem[]>;
    clearMissing(): Promise<RecentItem[]>;
  };
  print: {
    images(request: PrintImagesRequest): Promise<PrintResult>;
  };
  log: {
    write(message: string): void;
    revealFolder(): void;
  };
  shell: {
    openPath(path: string): void;
  };
  jobs: {
    run(request: JobRequest): Promise<JobResult>;
  };
  onOpenFile(cb: (path: string) => void): () => void;
}
