import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdaterStatus } from '../shared/ipc.ts';
import type { Logger } from './logger.ts';

let latest: UpdaterStatus = { kind: 'idle' };

export function currentStatus(): UpdaterStatus {
  return latest;
}

export function initUpdater(send: (status: UpdaterStatus) => void, log: Logger): void {
  const push = (status: UpdaterStatus): void => {
    latest = status;
    send(status);
  };

  // alpha / beta 要靠这个才看得见（spec §6）
  autoUpdater.allowPrerelease = true;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => push({ kind: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    log.info(`发现新版本 ${info.version}`);
    push({ kind: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => push({ kind: 'none' }));
  autoUpdater.on('download-progress', (p) => push({ kind: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    log.info(`新版本 ${info.version} 已下载`);
    push({ kind: 'downloaded', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    // 设计 §8：检查更新失败不弹窗，只记日志，「关于」里显示原因
    log.error('检查更新失败', err);
    push({ kind: 'error', message: err.message });
  });
}

export async function checkForUpdates(log: Logger): Promise<void> {
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    log.error('检查更新抛出异常', err);
  }
}

export function quitAndInstall(): void {
  autoUpdater.quitAndInstall();
}

/** 开发模式下 electron-updater 会拒绝工作，除非有 dev-app-update.yml。 */
export function updaterUsable(): boolean {
  return app.isPackaged || process.env.KAIJUAN_FORCE_UPDATER === '1';
}
