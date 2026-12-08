// 主进程入口。单实例、协议、IPC、更新在后面的 Task 里接进来。
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { createLogger } from './logger.ts';
import { registerSchemes } from './protocol.ts';
import { createWindow } from './window.ts';

// ⚠️ 必须在 app ready 之前，且只能调一次。
registerSchemes();

let win: BrowserWindow | undefined;

void app.whenReady().then(() => {
  win = createWindow(createLogger(join(app.getPath('userData'), 'logs')));
});

app.on('window-all-closed', () => {
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});

export function mainWindow(): BrowserWindow | undefined {
  return win;
}
