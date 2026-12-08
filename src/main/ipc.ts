import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import type { AppInfo, AuthorizedFile, RecentItem } from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';
import type { AuthorizedFiles } from './authorized-files.ts';
import { runJob } from './jobs.ts';
import type { Logger } from './logger.ts';
import { FILE_SCHEME } from './protocol.ts';
import { addRecent, removeRecent } from './recent.ts';
import * as store from './store.ts';
import { checkForUpdates, quitAndInstall, updaterUsable } from './updater.ts';

export interface IpcDeps {
  files: AuthorizedFiles;
  log: Logger;
  logDir: string;
  window: () => BrowserWindow | undefined;
}

function recentItems(): RecentItem[] {
  return (store.load().recent ?? []).map((e) => ({ ...e, missing: !existsSync(e.path) }));
}

export function noteOpened(path: string): void {
  store.update({ recent: addRecent(store.load().recent ?? [], path, Date.now()) });
}

export function registerIpc(deps: IpcDeps): void {
  const { files, log, logDir } = deps;

  ipcMain.on(CH.windowMinimize, () => deps.window()?.minimize());
  ipcMain.on(CH.windowMaximizeToggle, () => {
    const win = deps.window();
    if (win === undefined) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on(CH.windowClose, () => deps.window()?.close());

  ipcMain.handle(CH.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    prerelease: app.getVersion().includes('-'),
    userData: app.getPath('userData'),
    logDir,
    packaged: app.isPackaged,
  }));

  ipcMain.handle(CH.dialogOpenFile, async (): Promise<string | undefined> => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  ipcMain.handle(CH.fileAuthorize, (_e, path: unknown): AuthorizedFile => {
    if (typeof path !== 'string' || path === '') throw new Error('授权需要一个文件路径');
    // 先解成绝对真实路径（解符号链接）再入表，免得同一文件有多种写法
    const real = realpathSync.native(path);
    const token = files.authorize(real);
    noteOpened(real);
    log.info(`授权读取 ${real}`);
    return { url: `${FILE_SCHEME}://${token}`, token, path: real };
  });

  ipcMain.handle(CH.recentList, (): RecentItem[] => recentItems());
  ipcMain.handle(CH.recentRemove, (_e, path: unknown): RecentItem[] => {
    if (typeof path !== 'string') throw new Error('移除需要一个文件路径');
    store.update({ recent: removeRecent(store.load().recent ?? [], path) });
    return recentItems();
  });

  ipcMain.on(CH.logWrite, (_e, message: unknown) => {
    if (typeof message === 'string') log.info(`[界面] ${message}`);
  });
  ipcMain.on(CH.logRevealFolder, () => {
    void shell.openPath(logDir);
  });
  ipcMain.on(CH.shellOpenPath, (_e, path: unknown) => {
    if (typeof path === 'string') void shell.showItemInFolder(path);
  });

  ipcMain.handle(CH.jobsRun, async (_e, request: unknown): Promise<JobResult> => {
    const req = request as JobRequest;
    if (req?.kind !== 'smoke') return { ok: false, error: `未知任务类型 ${String(req?.kind)}` };
    log.info(`派任务 ${req.kind}`);
    return runJob(req);
  });

  ipcMain.handle(CH.updaterCheck, async (): Promise<void> => {
    if (!updaterUsable()) {
      log.info('开发模式下跳过检查更新（要演练请设 KAIJUAN_FORCE_UPDATER=1）');
      return;
    }
    await checkForUpdates(log);
  });
  ipcMain.on(CH.updaterInstall, () => quitAndInstall());
}

export function rendererDir(): string {
  return join(__dirname, '../renderer');
}
