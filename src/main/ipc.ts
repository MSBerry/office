import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import type {
  AppInfo,
  AuthorizedFile,
  ExportSheetPdfRequest,
  ExportSheetPdfResult,
  ExportWordPdfRequest,
  ExportWordPdfResult,
  PageNumberOptions,
  PrintImagesRequest,
  PrintResult,
  PrintSheetRequest,
  PrintWordRequest,
  RecentItem,
  RecoverySaveRequest,
  RecoverySaveSheetRequest,
  RecoverySaveWordRequest,
  RecoverySnapshot,
  RestoredSheetSnapshot,
  RestoredWordSnapshot,
  SaveAsRequest,
  SaveAsResult,
  SaveFileRequest,
  SaveFileResult,
  SignatureRecord,
  WatermarkOptions,
} from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';
import { atomicWriteFile, readFileStamp } from './atomic-write.ts';
import type { AuthorizedFiles } from './authorized-files.ts';
import { cancelJob, runJob } from './jobs.ts';
import type { Logger } from './logger.ts';
import { defaultDerivedPath } from './output-path.ts';
import { applyPageNumbersToPdf, applyWatermarkToPdf } from './pdf-content-stamp.ts';
import { pdfHasSignature } from './pdf-signature.ts';
import {
  exportSheetWorkbookToPdf,
  exportWordDocumentToPdf,
  printRenderedImages,
  printSheetWorkbook,
  printWordDocument,
} from './print.ts';
import { FILE_SCHEME } from './protocol.ts';
import { addRecent, removeRecent } from './recent.ts';
import {
  listRecoverySnapshots,
  readSheetRecoveryWorkbook,
  readWordRecoveryPayload,
  removeRecoverySnapshot,
  writeRecoverySnapshot,
  writeSheetRecoverySnapshot,
  writeWordRecoverySnapshot,
} from './recovery.ts';
import { deleteSignature, listSignatures, saveSignature } from './signatures.ts';
import * as store from './store.ts';
import { checkForUpdates, quitAndInstall, updaterUsable } from './updater.ts';
import { forceCloseWindow } from './window.ts';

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

function recoveryDir(): string {
  return join(app.getPath('userData'), 'recovery');
}

function signaturesDir(): string {
  return join(app.getPath('userData'), 'signatures');
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff']);

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new Error('需要二进制数据（Uint8Array）');
}

function detectSignatureSafe(filePath: string): boolean {
  try {
    const bytes = readFileSync(filePath);
    return pdfHasSignature(bytes);
  } catch {
    return false;
  }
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
  ipcMain.on(CH.windowForceClose, () => forceCloseWindow(deps.window()));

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
      filters: [
        { name: '所有支持文档（PDF / 表格 / 文字）', extensions: ['pdf', 'xlsx', 'csv', 'tsv', 'docx', 'md', 'txt'] },
        { name: 'PDF 文档', extensions: ['pdf'] },
        { name: '电子表格（.xlsx / .csv / .tsv）', extensions: ['xlsx', 'csv', 'tsv'] },
        { name: '文字文档（.docx / .md / .txt）', extensions: ['docx', 'md', 'txt'] },
      ],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  ipcMain.handle(CH.dialogOpenFiles, async (_e, title: unknown): Promise<string[]> => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title !== '' ? title : '选择 PDF 文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle(CH.dialogSaveFile, async (_e, defaultPath: unknown, title: unknown): Promise<string | undefined> => {
    const result = await dialog.showSaveDialog({
      title: typeof title === 'string' && title !== '' ? title : '保存 PDF 文件',
      defaultPath: typeof defaultPath === 'string' && defaultPath !== '' ? defaultPath : undefined,
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    return result.canceled ? undefined : result.filePath;
  });

  ipcMain.handle(
    CH.dialogOpenDirectory,
    async (_e, defaultPath: unknown, title: unknown): Promise<string | undefined> => {
      const result = await dialog.showOpenDialog({
        title: typeof title === 'string' && title !== '' ? title : '选择输出文件夹',
        defaultPath: typeof defaultPath === 'string' && defaultPath !== '' ? defaultPath : undefined,
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
  );

  ipcMain.handle(CH.dialogOpenImage, async (_e, title: unknown): Promise<string | undefined> => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title !== '' ? title : '选择图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件（PNG / JPG / WebP / TIFF）', extensions: ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff'] }],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  ipcMain.handle(CH.dialogOpenImages, async (_e, title: unknown): Promise<string[]> => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title !== '' ? title : '选择多张图片（不支持 HEIC）',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片文件（PNG / JPG / WebP / TIFF）', extensions: ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle(CH.dialogOpenSheet, async (_e, title: unknown): Promise<string | undefined> => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title !== '' ? title : '选择电子表格文件',
      properties: ['openFile'],
      filters: [{ name: '电子表格（.xlsx / .csv / .tsv）', extensions: ['xlsx', 'csv', 'tsv'] }],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  ipcMain.handle(CH.dialogOpenWord, async (_e, title: unknown): Promise<string | undefined> => {
    const result = await dialog.showOpenDialog({
      title: typeof title === 'string' && title !== '' ? title : '选择文字文档',
      properties: ['openFile'],
      filters: [{ name: '文字文档（.docx / .md / .txt）', extensions: ['docx', 'md', 'txt'] }],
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
    const hasSignature = extname(real).toLowerCase() === '.pdf' ? detectSignatureSafe(real) : false;
    log.info(`授权读取 ${real}`);
    return {
      url: `${FILE_SCHEME}://${token}`,
      token,
      path: real,
      name: basename(real),
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      hasSignature,
    };
  });

  ipcMain.on(CH.fileRevoke, (_e, token: unknown) => {
    // 禁止渲染进程误吊销回退字体 token
    if (typeof token === 'string' && token !== '' && token !== fontToken) {
      files.revoke(token);
    }
  });

  ipcMain.handle(CH.fileSave, (_e, raw: unknown): SaveFileResult => {
    const req = raw as SaveFileRequest;
    if (typeof req?.path !== 'string' || req.path === '') {
      return { ok: false, reason: 'io-error', error: '缺少目标文件路径' };
    }
    const bytes = toUint8Array(req.bytes);
    const res = atomicWriteFile(req.path, bytes, {
      expectedStamp: req.expectedStamp,
      force: req.force,
    });
    if (!res.ok) return res;
    noteOpened(res.path);
    log.info(`已保存 ${res.path}（${bytes.byteLength} 字节）`);
    return { ok: true, path: res.path, name: basename(res.path), stamp: res.stamp };
  });

  ipcMain.handle(CH.fileSaveAs, async (_e, raw: unknown): Promise<SaveAsResult> => {
    const req = raw as SaveAsRequest;
    const bytes = toUint8Array(req?.bytes);
    const picked = await dialog.showSaveDialog({
      title: req.title ?? '另存为',
      defaultPath: req.defaultPath,
      filters: req.filters && req.filters.length > 0 ? req.filters : [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    if (picked.canceled || picked.filePath === undefined) {
      return { ok: false, cancelled: true };
    }
    const res = atomicWriteFile(picked.filePath, bytes, { force: true });
    if (!res.ok) {
      return {
        ok: false,
        reason: res.reason === 'locked' ? 'locked' : 'io-error',
        error: res.reason === 'external-conflict' ? '文件冲突' : res.error,
      };
    }
    noteOpened(res.path);
    log.info(`已另存为 ${res.path}（${bytes.byteLength} 字节）`);
    return { ok: true, path: res.path, name: basename(res.path), stamp: res.stamp };
  });

  ipcMain.handle(CH.fileReadBytes, (_e, path: unknown): Uint8Array => {
    if (typeof path !== 'string' || path === '') throw new Error('读取需要一个文件路径');
    const real = realpathSync.native(path);
    if (extname(real).toLowerCase() !== '.pdf') {
      throw new Error('仅允许读取 PDF 文件');
    }
    return new Uint8Array(readFileSync(real));
  });

  ipcMain.handle(CH.fileReadImageBytes, (_e, path: unknown): Uint8Array => {
    if (typeof path !== 'string' || path === '') throw new Error('读取需要一个图片路径');
    const real = realpathSync.native(path);
    if (!IMAGE_EXTS.has(extname(real).toLowerCase())) {
      throw new Error('仅支持 PNG / JPG / WebP / TIFF 图片');
    }
    return new Uint8Array(readFileSync(real));
  });

  ipcMain.handle(CH.signaturesList, (): SignatureRecord[] => listSignatures(signaturesDir()));
  ipcMain.handle(CH.signaturesSave, (_e, name: unknown, pngBytes: unknown): SignatureRecord => {
    const label = typeof name === 'string' ? name : '我的签名';
    return saveSignature(signaturesDir(), label, toUint8Array(pngBytes));
  });
  ipcMain.handle(CH.signaturesDelete, (_e, id: unknown): SignatureRecord[] => {
    if (typeof id !== 'string' || id === '') return listSignatures(signaturesDir());
    return deleteSignature(signaturesDir(), id);
  });

  let cachedNotoBytes: Uint8Array | undefined;
  const loadNotoBytes = (): Uint8Array => {
    if (cachedNotoBytes === undefined) {
      cachedNotoBytes = new Uint8Array(readFileSync(fontRealPath));
    }
    return cachedNotoBytes;
  };

  ipcMain.handle(CH.pdfApplyWatermark, async (_e, pdfBytes: unknown, options: unknown): Promise<Uint8Array> => {
    const opt = options as WatermarkOptions;
    const normalized: WatermarkOptions =
      opt.kind === 'image' ? { ...opt, imageBytes: toUint8Array(opt.imageBytes) } : opt;
    log.info(`写入${normalized.kind === 'text' ? '文字' : '图片'}水印`);
    return applyWatermarkToPdf(toUint8Array(pdfBytes), normalized, loadNotoBytes());
  });

  ipcMain.handle(CH.pdfApplyPageNumbers, async (_e, pdfBytes: unknown, options: unknown): Promise<Uint8Array> => {
    const opt = options as PageNumberOptions;
    log.info('写入页码');
    return applyPageNumbersToPdf(toUint8Array(pdfBytes), opt, loadNotoBytes());
  });

  ipcMain.handle(CH.fileDefaultDerivedPath, (_e, sourcePath: unknown, operation: unknown): string => {
    if (typeof sourcePath !== 'string' || sourcePath === '') throw new Error('缺少源文件路径');
    const op = typeof operation === 'string' && operation !== '' ? operation : '导出';
    return defaultDerivedPath(sourcePath, op);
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

  ipcMain.handle(CH.printSheet, async (_e, request: unknown): Promise<PrintResult> => {
    const req = request as PrintSheetRequest;
    if (!req?.workbook || !req?.options) return { ok: false, error: '无效的表格打印请求' };
    return printSheetWorkbook(req, log);
  });

  ipcMain.handle(CH.sheetsExportPdf, async (_e, request: unknown): Promise<ExportSheetPdfResult> => {
    const req = request as ExportSheetPdfRequest;
    if (!req?.workbook || !req?.options) return { ok: false, error: '无效的导出 PDF 请求' };
    return exportSheetWorkbookToPdf(req, log);
  });

  ipcMain.handle(CH.printWord, async (_e, request: unknown): Promise<PrintResult> => {
    const req = request as PrintWordRequest;
    if (typeof req?.html !== 'string' || !req?.ast || !req?.options) return { ok: false, error: '无效的文字打印请求' };
    return printWordDocument(req, log);
  });

  ipcMain.handle(CH.wordExportPdf, async (_e, request: unknown): Promise<ExportWordPdfResult> => {
    const req = request as ExportWordPdfRequest;
    if (typeof req?.html !== 'string' || !req?.ast || !req?.options) return { ok: false, error: '无效的文字导出 PDF 请求' };
    return exportWordDocumentToPdf(req, log);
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

  const ALLOWED_JOB_KINDS = new Set([
    'smoke',
    'merge',
    'split',
    'pdf-to-images',
    'images-to-pdf',
    'compress',
    'encrypt',
    'decrypt',
    'ocr',
    'sheets-open',
    'sheets-serialize',
    'word-open',
    'word-serialize',
  ]);

  ipcMain.handle(CH.jobsRun, async (_e, request: unknown): Promise<JobResult> => {
    const req = request as JobRequest;
    if (typeof req?.kind !== 'string' || !ALLOWED_JOB_KINDS.has(req.kind)) {
      return { ok: false, error: `未知任务类型 ${String((req as { kind?: unknown })?.kind)}` };
    }
    // ⚠️ 只记任务类型，绝不记录密码、单元格内容或公式明细（设计 §8）
    log.info(`派任务 ${req.kind}`);
    const result = await runJob(req, {
      onProgress: (progress) => {
        const win = deps.window();
        if (win !== undefined && !win.isDestroyed()) {
          win.webContents.send(CH.jobsProgress, progress);
        }
      },
    });
    if (result.ok && (result.kind === 'sheets-open' || result.kind === 'word-open')) {
      noteOpened(result.path);
    }
    return result;
  });

  ipcMain.handle(CH.jobsCancel, (_e, jobId: unknown): boolean => {
    if (typeof jobId !== 'string' || jobId === '') return false;
    log.info(`取消任务 ${jobId}`);
    return cancelJob(jobId);
  });

  ipcMain.handle(CH.recoverySave, (_e, raw: unknown): RecoverySnapshot => {
    const req = raw as RecoverySaveRequest;
    const bytes = toUint8Array(req?.bytes);
    return writeRecoverySnapshot(recoveryDir(), req.meta, bytes);
  });

  ipcMain.handle(CH.recoverySaveSheet, (_e, raw: unknown): RecoverySnapshot => {
    const req = raw as RecoverySaveSheetRequest;
    return writeSheetRecoverySnapshot(recoveryDir(), req.meta, req.workbook);
  });

  ipcMain.handle(CH.recoverySaveWord, (_e, raw: unknown): RecoverySnapshot => {
    const req = raw as RecoverySaveWordRequest;
    return writeWordRecoverySnapshot(recoveryDir(), req.meta, { html: req.html, ast: req.ast });
  });

  ipcMain.handle(CH.recoveryRemove, (_e, docId: unknown): void => {
    if (typeof docId === 'string' && docId !== '') {
      removeRecoverySnapshot(recoveryDir(), docId);
    }
  });

  ipcMain.handle(CH.recoveryList, (): RecoverySnapshot[] => listRecoverySnapshots(recoveryDir()));

  ipcMain.handle(
    CH.recoveryRestoreSheet,
    (_e, backupPath: unknown, originalPath: unknown): RestoredSheetSnapshot => {
      if (typeof backupPath !== 'string' || typeof originalPath !== 'string') {
        throw new Error('恢复表格副本需要副本路径与原路径');
      }
      const realBackup = realpathSync.native(backupPath);
      const workbook = readSheetRecoveryWorkbook(realBackup);
      const origStamp = originalPath !== '' ? readFileStamp(originalPath) : undefined;
      return {
        workbook,
        sizeBytes: origStamp?.size ?? statSync(realBackup).size,
        mtimeMs: origStamp?.mtimeMs,
      };
    },
  );

  ipcMain.handle(
    CH.recoveryRestoreWord,
    (_e, backupPath: unknown, originalPath: unknown): RestoredWordSnapshot => {
      if (typeof backupPath !== 'string' || typeof originalPath !== 'string') {
        throw new Error('恢复文字副本需要副本路径与原路径');
      }
      const realBackup = realpathSync.native(backupPath);
      const payload = readWordRecoveryPayload(realBackup);
      const origStamp = originalPath !== '' ? readFileStamp(originalPath) : undefined;
      return {
        html: payload.html,
        ast: payload.ast,
        sizeBytes: origStamp?.size ?? statSync(realBackup).size,
        mtimeMs: origStamp?.mtimeMs,
      };
    },
  );

  ipcMain.handle(CH.recoveryAuthorize, (_e, backupPath: unknown, originalPath: unknown): AuthorizedFile => {
    if (typeof backupPath !== 'string' || typeof originalPath !== 'string') {
      throw new Error('恢复授权需要副本路径与原路径');
    }
    const realBackup = realpathSync.native(backupPath);
    const stat = statSync(realBackup);
    const token = files.authorize(realBackup);
    // 外部冲突检测对比的是原始磁盘文件的 stamp（若原文件仍存在）
    const origStamp = readFileStamp(originalPath);
    const hasSignature = existsSync(originalPath) ? detectSignatureSafe(originalPath) : detectSignatureSafe(realBackup);
    return {
      url: `${FILE_SCHEME}://${token}`,
      token,
      path: originalPath,
      name: basename(originalPath),
      sizeBytes: stat.size,
      mtimeMs: origStamp?.mtimeMs ?? stat.mtimeMs,
      hasSignature,
    };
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
