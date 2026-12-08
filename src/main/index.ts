// 主进程入口。本 Task 只负责「窗口能起来」，单实例、协议、IPC 等在后面的 Task 里接进来。
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';

let win: BrowserWindow | undefined;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    backgroundColor: '#f3f4f6', // 先上底色，避免启动时白闪一下
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  if (process.env.ELECTRON_RENDERER_URL !== undefined) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

void app.whenReady().then(() => {
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});
