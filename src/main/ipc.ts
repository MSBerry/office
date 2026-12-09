import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import type { AppInfo, AuthorizedFile, PrintImagesRequest, PrintResult, RecentItem } from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';
import type { AuthorizedFiles } from './authorized-files.ts';
import { runJob } from './jobs.ts';
import type { Logger } from './logger.ts';
import { printRenderedImages } from './print.ts';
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

function notoFontPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'fonts', 'NotoSansHans-Regular.otf')
    : join(__dirname, '../../node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');
}

function noticesPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md')
    : join(__dirname, '../../THIRD_PARTY_NOTICES.md');
}

export function registerIpc(deps: IpcDeps): void {
  const { files, log, logDir } = deps;

  // 启动时即把回退字体加入白名单，避免渲染进程为拿字体另开专用通道
  const fontRealPath = realpathSync.native(notoFontPath());
  const fontToken = files.authorize(fontRealPath);
  const fontUrl = `${FILE_SCHEME}://${fontToken}`;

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
    fontUrl,
  }));

  ipcMain.handle(CH.appNotices, (): string => {
    try {
      return readFileSync(noticesPath(), 'utf8');
    } catch {
      return '未找到 THIRD_PARTY_NOTICES.md。';
    }
  });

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
    const stat = statSync(real);
    const token = files.authorize(real);
    noteOpened(real);
    log.info(`授权读取 ${real}`);
    return {
      url: `${FILE_SCHEME}://${token}`,
      token,
      path: real,
      name: basename(real),
      sizeBytes: stat.size,
    };
  });

  ipcMain.on(CH.fileRevoke, (_e, token: unknown) => {
    // 禁止渲染进程误吊销回退字体 token
    if (typeof token === 'string' && token !== '' && token !== fontToken) {
      files.revoke(token);
    }
  });

  ipcMain.handle(CH.recentList, (): RecentItem[] => recentItems());
  ipcMain.handle(CH.recentRemove, (_e, path: unknown): RecentItem[] => {
    if (typeof path !== 'string') throw new Error('移除需要一个文件路径');
    store.update({ recent: removeRecent(store.load().recent ?? [], path) });
    return recentItems();
  });
  ipcMain.handle(CH.recentClearMissing, (): RecentItem[] => {
    const kept = (store.load().recent ?? []).filter((e) => existsSync(e.path));
    store.update({ recent: kept });
    return recentItems();
  });

  ipcMain.handle(CH.printImages, async (_e, request: unknown): Promise<PrintResult> => {
    const req = request as PrintImagesRequest;
    if (!Array.isArray(req?.pages)) return { ok: false, error: '无效的打印请求' };
    return printRenderedImages(req, log);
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
