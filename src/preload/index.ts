// 渲染进程唯一能看到的桥。只有这里列出的方法存在，别的一概没有。
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { CH } from '../shared/ipc.ts';
import type {
  AppInfo,
  AuthorizedFile,
  KaijuanApi,
  PrintImagesRequest,
  PrintResult,
  RecentItem,
  UpdaterStatus,
  WindowState,
} from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.off(channel, listener);
  };
}

const api: KaijuanApi = {
  window: {
    minimize: () => ipcRenderer.send(CH.windowMinimize),
    maximizeToggle: () => ipcRenderer.send(CH.windowMaximizeToggle),
    close: () => ipcRenderer.send(CH.windowClose),
    onState: (cb) => subscribe<WindowState>(CH.windowState, cb),
  },
  app: {
    info: () => ipcRenderer.invoke(CH.appInfo) as Promise<AppInfo>,
    notices: () => ipcRenderer.invoke(CH.appNotices) as Promise<string>,
  },
  updater: {
    check: () => ipcRenderer.invoke(CH.updaterCheck) as Promise<void>,
    install: () => ipcRenderer.send(CH.updaterInstall),
    onStatus: (cb) => subscribe<UpdaterStatus>(CH.updaterStatus, cb),
  },
  dialog: {
    openFile: () => ipcRenderer.invoke(CH.dialogOpenFile) as Promise<string | undefined>,
  },
  files: {
    authorize: (path) => ipcRenderer.invoke(CH.fileAuthorize, path) as Promise<AuthorizedFile>,
    revoke: (token) => ipcRenderer.send(CH.fileRevoke, token),
    pathForFile: (file) => webUtils.getPathForFile(file),
  },
  recent: {
    list: () => ipcRenderer.invoke(CH.recentList) as Promise<RecentItem[]>,
    remove: (path) => ipcRenderer.invoke(CH.recentRemove, path) as Promise<RecentItem[]>,
    clearMissing: () => ipcRenderer.invoke(CH.recentClearMissing) as Promise<RecentItem[]>,
  },
  print: {
    images: (request: PrintImagesRequest) => ipcRenderer.invoke(CH.printImages, request) as Promise<PrintResult>,
  },
  log: {
    write: (message) => ipcRenderer.send(CH.logWrite, message),
    revealFolder: () => ipcRenderer.send(CH.logRevealFolder),
  },
  shell: {
    openPath: (path) => ipcRenderer.send(CH.shellOpenPath, path),
  },
  jobs: {
    run: (request: JobRequest) => ipcRenderer.invoke(CH.jobsRun, request) as Promise<JobResult>,
  },
  onOpenFile: (cb) => subscribe<string>(CH.openFile, cb),
};

contextBridge.exposeInMainWorld('kaijuan', api);
