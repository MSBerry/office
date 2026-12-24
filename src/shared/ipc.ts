// 主进程与渲染进程之间的全部约定。通道名只在这里出现，别在各处写字面量。
import type { JobProgress, JobRequest, JobResult } from './jobs.ts';
import type { CsvEncoding, SheetPrintOptions, SheetSourceFormat, UniverWorkbookData } from './sheets.ts';
import type { KaijuanDocAst, WordPrintOptions, WordSourceFormat, WordTextEncoding } from './word.ts';
import type { PageNumberOptions, WatermarkOptions } from './watermark-layout.ts';

export type { PageNumberOptions, WatermarkOptions };

export interface SignatureRecord {
  id: string;
  name: string;
  createdAt: number;
  pngBase64: string;
}

export const CH = {
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximizeToggle',
  windowClose: 'window:close',
  windowForceClose: 'window:forceClose',
  windowState: 'window:state',
  appCloseRequest: 'app:closeRequest',
  appInfo: 'app:info',
  appNotices: 'app:notices',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  dialogOpenFile: 'dialog:openFile',
  dialogOpenFiles: 'dialog:openFiles',
  dialogSaveFile: 'dialog:saveFile',
  dialogOpenDirectory: 'dialog:openDirectory',
  dialogOpenImage: 'dialog:openImage',
  dialogOpenImages: 'dialog:openImages',
  dialogOpenSheet: 'dialog:openSheet',
  dialogOpenWord: 'dialog:openWord',
  fileAuthorize: 'file:authorize',
  fileRevoke: 'file:revoke',
  fileSave: 'file:save',
  fileSaveAs: 'file:saveAs',
  fileReadBytes: 'file:readBytes',
  fileReadImageBytes: 'file:readImageBytes',
  fileDefaultDerivedPath: 'file:defaultDerivedPath',
  signaturesList: 'signatures:list',
  signaturesSave: 'signatures:save',
  signaturesDelete: 'signatures:delete',
  pdfApplyWatermark: 'pdf:applyWatermark',
  pdfApplyPageNumbers: 'pdf:applyPageNumbers',
  recentList: 'recent:list',
  recentRemove: 'recent:remove',
  recentClearMissing: 'recent:clearMissing',
  printImages: 'print:images',
  printSheet: 'print:sheet',
  printWord: 'print:word',
  sheetsExportPdf: 'sheets:exportPdf',
  wordExportPdf: 'word:exportPdf',
  logWrite: 'log:write',
  logRevealFolder: 'log:revealFolder',
  shellOpenPath: 'shell:openPath',
  jobsRun: 'jobs:run',
  jobsCancel: 'jobs:cancel',
  jobsProgress: 'jobs:progress',
  recoverySave: 'recovery:save',
  recoverySaveSheet: 'recovery:saveSheet',
  recoverySaveWord: 'recovery:saveWord',
  recoveryRemove: 'recovery:remove',
  recoveryList: 'recovery:list',
  recoveryAuthorize: 'recovery:authorize',
  recoveryRestoreSheet: 'recovery:restoreSheet',
  recoveryRestoreWord: 'recovery:restoreWord',
  openFile: 'open-file',
} as const;

export interface WindowState {
  maximized: boolean;
}

export interface AppInfo {
  version: string;
  prerelease: boolean;
  userData: string;
  logDir: string;
  packaged: boolean;
  /** 预授权的思源黑体（Noto Sans SC）回退字体 URL，渲染进程启动 PDF 引擎时必配。 */
  fontUrl: string;
}

export type UpdaterStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'none' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string };

export interface FileStamp {
  mtimeMs: number;
  size: number;
}

/** file:authorize 的结果。url 就是渲染进程可以直接 fetch 的那个地址。 */
export interface AuthorizedFile {
  url: string;
  token: string;
  path: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  hasSignature: boolean;
}

export interface SaveFileRequest {
  path: string;
  bytes: Uint8Array;
  expectedStamp?: FileStamp;
  force?: boolean;
}

export type SaveFileResult =
  | { ok: true; path: string; name: string; stamp: FileStamp }
  | { ok: false; reason: 'external-conflict'; currentStamp: FileStamp }
  | { ok: false; reason: 'locked'; error: string }
  | { ok: false; reason: 'io-error'; error: string };

export interface SaveDialogFilter {
  name: string;
  extensions: string[];
}

export interface SaveAsRequest {
  bytes: Uint8Array;
  defaultPath?: string;
  title?: string;
  filters?: SaveDialogFilter[];
}

export type SaveAsResult =
  | { ok: true; path: string; name: string; stamp: FileStamp }
  | { ok: false; cancelled: true }
  | { ok: false; reason: 'locked' | 'io-error'; error: string };

export interface RecoveryMeta {
  docId: string;
  kind?: 'pdf' | 'sheets' | 'word';
  originalPath: string;
  name: string;
  savedAt: number;
  structuralEdit: boolean;
  untitled?: boolean;
  sourceFormat?: SheetSourceFormat;
  csvEncoding?: CsvEncoding;
  wordFormat?: WordSourceFormat;
  textEncoding?: WordTextEncoding;
}

export interface RecoverySnapshot extends RecoveryMeta {
  backupPath: string;
}

export interface RecoverySaveRequest {
  meta: RecoveryMeta;
  bytes: Uint8Array;
}

export interface RecoverySaveSheetRequest {
  meta: RecoveryMeta;
  workbook: UniverWorkbookData;
}

export interface RestoredSheetSnapshot {
  workbook: UniverWorkbookData;
  sizeBytes: number;
  mtimeMs?: number;
}

export interface RecoverySaveWordRequest {
  meta: RecoveryMeta;
  html: string;
  ast: KaijuanDocAst;
}

export interface RestoredWordSnapshot {
  html: string;
  ast: KaijuanDocAst;
  sizeBytes: number;
  mtimeMs?: number;
}

export interface RecentItem {
  path: string;
  openedAt: number;
  missing: boolean;
}

export interface PrintPageImage {
  dataUrl: string;
  widthPt: number;
  heightPt: number;
}

export interface PrintImagesRequest {
  title: string;
  pages: PrintPageImage[];
}

export interface PrintResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
}

export interface PrintSheetRequest {
  title: string;
  workbook: UniverWorkbookData;
  options: SheetPrintOptions;
}

export interface ExportSheetPdfRequest {
  title: string;
  workbook: UniverWorkbookData;
  options: SheetPrintOptions;
  /** 指定输出路径时直接原子写入；缺省时弹出系统「另存为 PDF」对话框。 */
  outputPath?: string;
  defaultPath?: string;
  /** 源文件路径（用于防护，绝不允许覆盖源文件）。 */
  sourcePath?: string;
}

export type ExportSheetPdfResult =
  | { ok: true; outputPath: string; name: string; bytes: number }
  | { ok: false; cancelled: true }
  | { ok: false; error: string };

export interface PrintWordRequest {
  title: string;
  html: string;
  ast: KaijuanDocAst;
  options: WordPrintOptions;
}

export interface ExportWordPdfRequest {
  title: string;
  html: string;
  ast: KaijuanDocAst;
  options: WordPrintOptions;
  /** 指定输出路径时直接原子写入；缺省时弹出系统「另存为 PDF」对话框。 */
  outputPath?: string;
  defaultPath?: string;
  /** 源文件路径（用于防护，绝不允许覆盖源文件）。 */
  sourcePath?: string;
}

export type ExportWordPdfResult =
  | { ok: true; outputPath: string; name: string; bytes: number }
  | { ok: false; cancelled: true }
  | { ok: false; error: string };

export interface KaijuanApi {
  window: {
    minimize(): void;
    maximizeToggle(): void;
    close(): void;
    forceClose(): void;
    onState(cb: (state: WindowState) => void): () => void;
    onCloseRequest(cb: () => void): () => void;
  };
  app: {
    info(): Promise<AppInfo>;
    notices(): Promise<string>;
  };
  updater: {
    check(): Promise<void>;
    install(): void;
    onStatus(cb: (status: UpdaterStatus) => void): () => void;
  };
  dialog: {
    openFile(): Promise<string | undefined>;
    openFiles(title?: string): Promise<string[]>;
    saveFile(defaultPath?: string, title?: string): Promise<string | undefined>;
    openDirectory(defaultPath?: string, title?: string): Promise<string | undefined>;
    openImage(title?: string): Promise<string | undefined>;
    openImages(title?: string): Promise<string[]>;
    openSheet(title?: string): Promise<string | undefined>;
    openWord(title?: string): Promise<string | undefined>;
  };
  files: {
    authorize(path: string): Promise<AuthorizedFile>;
    revoke(token: string): void;
    pathForFile(file: File): string;
    save(request: SaveFileRequest): Promise<SaveFileResult>;
    saveAs(request: SaveAsRequest): Promise<SaveAsResult>;
    readBytes(path: string): Promise<Uint8Array>;
    readImageBytes(path: string): Promise<Uint8Array>;
    defaultDerivedPath(sourcePath: string, operation: string): Promise<string>;
  };
  signatures: {
    list(): Promise<SignatureRecord[]>;
    save(name: string, pngBytes: Uint8Array): Promise<SignatureRecord>;
    delete(id: string): Promise<SignatureRecord[]>;
  };
  pdf: {
    applyWatermark(pdfBytes: Uint8Array, options: WatermarkOptions): Promise<Uint8Array>;
    applyPageNumbers(pdfBytes: Uint8Array, options: PageNumberOptions): Promise<Uint8Array>;
  };
  recent: {
    list(): Promise<RecentItem[]>;
    remove(path: string): Promise<RecentItem[]>;
    clearMissing(): Promise<RecentItem[]>;
  };
  print: {
    images(request: PrintImagesRequest): Promise<PrintResult>;
    sheet(request: PrintSheetRequest): Promise<PrintResult>;
    word(request: PrintWordRequest): Promise<PrintResult>;
  };
  sheets: {
    exportPdf(request: ExportSheetPdfRequest): Promise<ExportSheetPdfResult>;
  };
  word: {
    exportPdf(request: ExportWordPdfRequest): Promise<ExportWordPdfResult>;
  };
  log: {
    write(message: string): void;
    revealFolder(): void;
  };
  shell: {
    openPath(path: string): void;
  };
  jobs: {
    run(request: JobRequest): Promise<JobResult>;
    cancel(jobId: string): Promise<boolean>;
    onProgress(cb: (progress: JobProgress) => void): () => void;
  };
  recovery: {
    save(request: RecoverySaveRequest): Promise<RecoverySnapshot>;
    saveSheet(request: RecoverySaveSheetRequest): Promise<RecoverySnapshot>;
    saveWord(request: RecoverySaveWordRequest): Promise<RecoverySnapshot>;
    remove(docId: string): Promise<void>;
    list(): Promise<RecoverySnapshot[]>;
    authorize(backupPath: string, originalPath: string): Promise<AuthorizedFile>;
    restoreSheet(backupPath: string, originalPath: string): Promise<RestoredSheetSnapshot>;
    restoreWord(backupPath: string, originalPath: string): Promise<RestoredWordSnapshot>;
  };
  onOpenFile(cb: (path: string) => void): () => void;
}
