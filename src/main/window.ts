import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import { MIN_SIZE, resolveBounds } from './geometry.ts';
import type { Logger } from './logger.ts';
import * as store from './store.ts';
import { RENDERER_ORIGIN } from './protocol.ts';

const forceClosingWindows = new WeakSet<BrowserWindow>();

/** 由渲染进程完成未保存确认后调用，跳过关闭拦截并真正关窗。 */
export function forceCloseWindow(win: BrowserWindow | undefined): void {
  if (win === undefined || win.isDestroyed()) return;
  forceClosingWindows.add(win);
  win.close();
}

export function createWindow(log: Logger): BrowserWindow {
  const saved = store.load().window;
  const bounds = resolveBounds(saved, screen.getAllDisplays(), screen.getPrimaryDisplay());

  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    // 无边框：标签栏那一条自己当标题栏（设计 §5）。拖动区在渲染进程里用 -webkit-app-region 标。
    frame: false,
    backgroundColor: '#f3f4f6',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  let rendererReady = false;

  if (saved?.maximized === true) win.maximize();
  win.once('ready-to-show', () => win.show());

  // 最大化状态变了要推给渲染进程：自绘的那个按钮图标得跟着换
  const pushState = (): void => {
    if (!win.isDestroyed()) win.webContents.send(CH.windowState, { maximized: win.isMaximized() });
  };
  win.on('maximize', pushState);
  win.on('unmaximize', pushState);
  win.webContents.on('did-finish-load', () => {
    rendererReady = true;
    pushState();
  });

  win.on('close', (event) => {
    // getNormalBounds 给的是「没最大化时」的位置，正是下次要恢复的那个
    const b = win.getNormalBounds();
    store.update({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() } });

    // 设计 §6：有未保存改动时拦截关闭并弹出多文档确认清单；若渲染进程未就绪或已放行则直接关窗。
    if (!forceClosingWindows.has(win) && rendererReady && !win.webContents.isDestroyed()) {
      event.preventDefault();
      win.webContents.send(CH.appCloseRequest);
    }
  });

  // 设计 §8：界面进程崩了就重载窗口，别留一个白屏让用户以为程序死了。
  // 'clean-exit' 是正常关闭引起的，不重载，否则关窗时会又开一个。
  win.webContents.on('render-process-gone', (_event, details) => {
    rendererReady = false;
    log.error(`界面进程异常退出（${details.reason}）`);
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) win.reload();
  });

  if (process.env.ELECTRON_RENDERER_URL !== undefined) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadURL(`${RENDERER_ORIGIN}/index.html`);
  }
  return win;
}
