// 主进程入口。单实例、协议、IPC、更新在后面的 Task 里接进来。
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { runJob } from './jobs.ts';
import { createLogger } from './logger.ts';
import { registerSchemes } from './protocol.ts';
import { createWindow } from './window.ts';

// ⚠️ 必须在 app ready 之前，且只能调一次。
registerSchemes();

let win: BrowserWindow | undefined;

/** `npm run m1:child` 走这条：跑一次 smoke，把结果打到 stdout，然后退出。不开窗口。 */
async function runSmokeAndExit(): Promise<void> {
  const result = await runJob({ kind: 'smoke' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  app.exit(result.ok ? 0 : 1);
}

void app.whenReady().then(async () => {
  if (process.argv.includes('--smoke-job')) {
    await runSmokeAndExit();
    return;
  }
  win = createWindow(createLogger(join(app.getPath('userData'), 'logs')));
});

app.on('window-all-closed', () => {
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});

export function mainWindow(): BrowserWindow | undefined {
  return win;
}
