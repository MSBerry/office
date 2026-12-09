// 主进程与渲染进程之间的全部约定。通道名只在这里出现，别在各处写字面量。
import type { JobRequest, JobResult } from './jobs.ts';

export const CH = {
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximizeToggle',
  windowClose: 'window:close',
  windowState: 'window:state',
  appInfo: 'app:info',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  dialogOpenFile: 'dialog:openFile',
  fileAuthorize: 'file:authorize',
  recentList: 'recent:list',
  recentRemove: 'recent:remove',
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
}

export interface RecentItem {
  path: string;
  openedAt: number;
  missing: boolean;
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
  };
  recent: {
    list(): Promise<RecentItem[]>;
    remove(path: string): Promise<RecentItem[]>;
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
