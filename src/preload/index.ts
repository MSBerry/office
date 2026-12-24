// 渲染进程唯一能看到的桥。只有这里列出的方法存在，别的一概没有。
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { CH } from '../shared/ipc.ts';
import type {
  AppInfo,
  AuthorizedFile,
  ExportSheetPdfRequest,
  ExportSheetPdfResult,
  ExportWordPdfRequest,
  ExportWordPdfResult,
  KaijuanApi,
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
  UpdaterStatus,
  WatermarkOptions,
  WindowState,
} from '../shared/ipc.ts';
import type { JobProgress, JobRequest, JobResult } from '../shared/jobs.ts';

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
    forceClose: () => ipcRenderer.send(CH.windowForceClose),
    onState: (cb) => subscribe<WindowState>(CH.windowState, cb),
    onCloseRequest: (cb) => {
      const listener = (): void => cb();
      ipcRenderer.on(CH.appCloseRequest, listener);
      return () => {
        ipcRenderer.off(CH.appCloseRequest, listener);
      };
    },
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
    openFiles: (title) => ipcRenderer.invoke(CH.dialogOpenFiles, title) as Promise<string[]>,
    saveFile: (defaultPath, title) =>
      ipcRenderer.invoke(CH.dialogSaveFile, defaultPath, title) as Promise<string | undefined>,
    openDirectory: (defaultPath, title) =>
      ipcRenderer.invoke(CH.dialogOpenDirectory, defaultPath, title) as Promise<string | undefined>,
    openImage: (title) => ipcRenderer.invoke(CH.dialogOpenImage, title) as Promise<string | undefined>,
    openImages: (title) => ipcRenderer.invoke(CH.dialogOpenImages, title) as Promise<string[]>,
    openSheet: (title) => ipcRenderer.invoke(CH.dialogOpenSheet, title) as Promise<string | undefined>,
    openWord: (title) => ipcRenderer.invoke(CH.dialogOpenWord, title) as Promise<string | undefined>,
  },
  files: {
    authorize: (path) => ipcRenderer.invoke(CH.fileAuthorize, path) as Promise<AuthorizedFile>,
    revoke: (token) => ipcRenderer.send(CH.fileRevoke, token),
    pathForFile: (file) => webUtils.getPathForFile(file),
    save: (request: SaveFileRequest) => ipcRenderer.invoke(CH.fileSave, request) as Promise<SaveFileResult>,
    saveAs: (request: SaveAsRequest) => ipcRenderer.invoke(CH.fileSaveAs, request) as Promise<SaveAsResult>,
    readBytes: (path) => ipcRenderer.invoke(CH.fileReadBytes, path) as Promise<Uint8Array>,
    readImageBytes: (path) => ipcRenderer.invoke(CH.fileReadImageBytes, path) as Promise<Uint8Array>,
    defaultDerivedPath: (sourcePath, operation) =>
      ipcRenderer.invoke(CH.fileDefaultDerivedPath, sourcePath, operation) as Promise<string>,
  },
  signatures: {
    list: () => ipcRenderer.invoke(CH.signaturesList) as Promise<SignatureRecord[]>,
    save: (name, pngBytes) => ipcRenderer.invoke(CH.signaturesSave, name, pngBytes) as Promise<SignatureRecord>,
    delete: (id) => ipcRenderer.invoke(CH.signaturesDelete, id) as Promise<SignatureRecord[]>,
  },
  pdf: {
    applyWatermark: (pdfBytes: Uint8Array, options: WatermarkOptions) =>
      ipcRenderer.invoke(CH.pdfApplyWatermark, pdfBytes, options) as Promise<Uint8Array>,
    applyPageNumbers: (pdfBytes: Uint8Array, options: PageNumberOptions) =>
      ipcRenderer.invoke(CH.pdfApplyPageNumbers, pdfBytes, options) as Promise<Uint8Array>,
  },
  recent: {
    list: () => ipcRenderer.invoke(CH.recentList) as Promise<RecentItem[]>,
    remove: (path) => ipcRenderer.invoke(CH.recentRemove, path) as Promise<RecentItem[]>,
    clearMissing: () => ipcRenderer.invoke(CH.recentClearMissing) as Promise<RecentItem[]>,
  },
  print: {
    images: (request: PrintImagesRequest) => ipcRenderer.invoke(CH.printImages, request) as Promise<PrintResult>,
    sheet: (request: PrintSheetRequest) => ipcRenderer.invoke(CH.printSheet, request) as Promise<PrintResult>,
    word: (request: PrintWordRequest) => ipcRenderer.invoke(CH.printWord, request) as Promise<PrintResult>,
  },
  sheets: {
    exportPdf: (request: ExportSheetPdfRequest) =>
      ipcRenderer.invoke(CH.sheetsExportPdf, request) as Promise<ExportSheetPdfResult>,
  },
  word: {
    exportPdf: (request: ExportWordPdfRequest) =>
      ipcRenderer.invoke(CH.wordExportPdf, request) as Promise<ExportWordPdfResult>,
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
    cancel: (jobId: string) => ipcRenderer.invoke(CH.jobsCancel, jobId) as Promise<boolean>,
    onProgress: (cb) => subscribe<JobProgress>(CH.jobsProgress, cb),
  },
  recovery: {
    save: (request: RecoverySaveRequest) => ipcRenderer.invoke(CH.recoverySave, request) as Promise<RecoverySnapshot>,
    saveSheet: (request: RecoverySaveSheetRequest) =>
      ipcRenderer.invoke(CH.recoverySaveSheet, request) as Promise<RecoverySnapshot>,
    saveWord: (request: RecoverySaveWordRequest) =>
      ipcRenderer.invoke(CH.recoverySaveWord, request) as Promise<RecoverySnapshot>,
    remove: (docId: string) => ipcRenderer.invoke(CH.recoveryRemove, docId) as Promise<void>,
    list: () => ipcRenderer.invoke(CH.recoveryList) as Promise<RecoverySnapshot[]>,
    authorize: (backupPath: string, originalPath: string) =>
      ipcRenderer.invoke(CH.recoveryAuthorize, backupPath, originalPath) as Promise<AuthorizedFile>,
    restoreSheet: (backupPath: string, originalPath: string) =>
      ipcRenderer.invoke(CH.recoveryRestoreSheet, backupPath, originalPath) as Promise<RestoredSheetSnapshot>,
    restoreWord: (backupPath: string, originalPath: string) =>
      ipcRenderer.invoke(CH.recoveryRestoreWord, backupPath, originalPath) as Promise<RestoredWordSnapshot>,
  },
  onOpenFile: (cb) => subscribe<string>(CH.openFile, cb),
};

contextBridge.exposeInMainWorld('kaijuan', api);
