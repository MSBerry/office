// 主进程入口。
import { BrowserWindow, app } from 'electron';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import { openablePathsFromArgv } from './argv.ts';
import { createAuthorizedFiles } from './authorized-files.ts';
import { runJob } from './jobs.ts';
import { createLogger } from './logger.ts';
import { RENDERER_ORIGIN, handleSchemes, registerSchemes } from './protocol.ts';
import { noteOpened, registerIpc, rendererDir } from './ipc.ts';
import { checkForUpdates, currentStatus, initUpdater, updaterUsable } from './updater.ts';
import { createWindow } from './window.ts';

// ⚠️ 必须在 app ready 之前，且只能调一次。
registerSchemes();

const files = createAuthorizedFiles();
let win: BrowserWindow | undefined;
let log: ReturnType<typeof createLogger> | undefined;

/** 单实例锁：第二次启动把文件交给已经开着的窗口，自己退出（设计 §5）。 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const paths = openablePathsFromArgv(argv);
    if (win === undefined) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    for (const p of paths) {
      noteOpened(p);
      log?.info(`第二实例送来 ${p}`);
      win.webContents.send(CH.openFile, p);
    }
  });

  void app.whenReady().then(async () => {
    const logDir = join(app.getPath('userData'), 'logs');
    log = createLogger(logDir);

    // 未预期的异常不吞掉：记日志（设计 §8）
    process.on('uncaughtException', (err) => log?.error('主进程未捕获异常', err));
    process.on('unhandledRejection', (reason) => log?.error('主进程未处理的 Promise 拒绝', reason));

    if (process.argv.includes('--smoke-job')) {
      const result = await runJob({ kind: 'smoke' });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      app.exit(result.ok ? 0 : 1);
      return;
    }

    const devOrigin =
      process.env.ELECTRON_RENDERER_URL === undefined
        ? undefined
        : new URL(process.env.ELECTRON_RENDERER_URL).origin;
    handleSchemes(rendererDir(), files, devOrigin === undefined ? [RENDERER_ORIGIN] : [RENDERER_ORIGIN, devOrigin]);

    registerIpc({ files, log, logDir, window: () => win });
    initUpdater(
      (status) => {
        if (win !== undefined && !win.isDestroyed()) win.webContents.send(CH.updaterStatus, status);
      },
      log,
    );
    win = createWindow(log);

    // 窗口加载完先把当前状态补推一次：窗口没加载好之前推的那几条会丢，
    // 而「上次检查更新失败」正是要在重载之后还看得见。
    win.webContents.on('did-finish-load', () => {
      win?.webContents.send(CH.updaterStatus, currentStatus());
    });

    // 启动后静默查一次。失败只记日志，不弹窗（设计 §8）。
    if (updaterUsable() && process.env.KAIJUAN_E2E !== '1') {
      void checkForUpdates(log);
    }

    // 第一次启动时双击/拖入桌面图标带进来的一个或多个文件（PDF / 表格）
    const initialPaths = openablePathsFromArgv(process.argv);
    if (initialPaths.length > 0) {
      for (const p of initialPaths) {
        noteOpened(p);
        log.info(`启动参数带来 ${p}`);
      }
      win.webContents.once('did-finish-load', () => {
        for (const p of initialPaths) {
          win?.webContents.send(CH.openFile, p);
        }
      });
    }

    win.on('closed', () => {
      win = undefined;
    });
  });
}

app.on('window-all-closed', () => {
  files.revokeAll();
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});
