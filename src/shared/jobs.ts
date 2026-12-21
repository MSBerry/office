// 任务协议：运行在独立 utilityProcess 里的重活（smoke / merge / split / pdf-to-images / images-to-pdf / compress / encrypt / decrypt）。
import type { SplitPart } from './split-plan.ts';
import type { CsvEncoding, SheetSourceFormat, UniverWorkbookData } from './sheets.ts';
import type { KaijuanDocAst, WordSourceFormat, WordTextEncoding } from './word.ts';

export type CompressPresetId = 'light' | 'medium' | 'strong';
export type ImagePdfPageSize = 'a4' | 'letter' | 'image';

export interface SmokeRequest {
  kind: 'smoke';
  jobId?: string;
}

export interface MergeInputItem {
  path: string;
  /** 可选 1-based 页码范围（如 `1-3, 5`）；留空表示合并全部页面。 */
  range?: string;
}

export interface MergeRequest {
  kind: 'merge';
  jobId: string;
  inputs: MergeInputItem[];
  outputPath: string;
}

export interface SplitRequest {
  kind: 'split';
  jobId: string;
  sourcePath: string;
  outputDir: string;
  parts: SplitPart[];
}

export interface PdfToImagesRequest {
  kind: 'pdf-to-images';
  jobId: string;
  sourcePath: string;
  outputDir: string;
  format: 'png' | 'jpeg';
  dpi: 72 | 150 | 300;
  pageRange?: string;
}

export interface ImagesToPdfRequest {
  kind: 'images-to-pdf';
  jobId: string;
  imagePaths: string[];
  outputPath: string;
  pageSize: ImagePdfPageSize;
  marginMm: number;
}

export interface CompressRequest {
  kind: 'compress';
  jobId: string;
  inputs: string[];
  preset: CompressPresetId;
}

export interface EncryptRequest {
  kind: 'encrypt';
  jobId: string;
  sourcePath: string;
  outputPath: string;
  openPassword: string;
  ownerPassword: string;
  compatOldReaders: boolean;
  forbidPrint: boolean;
  forbidCopy: boolean;
  forbidModify: boolean;
}

export interface DecryptRequest {
  kind: 'decrypt';
  jobId: string;
  sourcePath: string;
  outputPath: string;
  password: string;
}

export interface OcrRequest {
  kind: 'ocr';
  jobId: string;
  sourcePath: string;
  outputPath: string;
  pageRange?: string;
  skipPagesWithText: boolean;
}

export interface SheetsOpenRequest {
  kind: 'sheets-open';
  jobId: string;
  sourcePath: string;
  unitId: string;
}

export interface SheetsSerializeRequest {
  kind: 'sheets-serialize';
  jobId: string;
  workbook: UniverWorkbookData;
  format: SheetSourceFormat;
  csvEncoding?: CsvEncoding;
  sheetId?: string;
}

export interface WordOpenRequest {
  kind: 'word-open';
  jobId: string;
  sourcePath: string;
}

export interface WordSerializeRequest {
  kind: 'word-serialize';
  jobId: string;
  html: string;
  baseAst?: KaijuanDocAst;
  format: WordSourceFormat;
  textEncoding?: WordTextEncoding;
}

export type JobRequest =
  | SmokeRequest
  | MergeRequest
  | SplitRequest
  | PdfToImagesRequest
  | ImagesToPdfRequest
  | CompressRequest
  | EncryptRequest
  | DecryptRequest
  | OcrRequest
  | SheetsOpenRequest
  | SheetsSerializeRequest
  | WordOpenRequest
  | WordSerializeRequest;

export interface JobProgress {
  jobId: string;
  percent: number;
  message: string;
}

export interface SmokeOk {
  ok: true;
  kind?: 'smoke';
  pageCount: number;
  pngBytes: number;
  fontBytes: number;
  ms: number;
}

export interface MergeOk {
  ok: true;
  kind: 'merge';
  outputPath: string;
  pageCount: number;
  bytes: number;
}

export interface SplitOk {
  ok: true;
  kind: 'split';
  outputPaths: string[];
}

export interface PdfToImagesOk {
  ok: true;
  kind: 'pdf-to-images';
  outputPaths: string[];
}

export interface ImagesToPdfOk {
  ok: true;
  kind: 'images-to-pdf';
  outputPath: string;
  pageCount: number;
  bytes: number;
}

export interface CompressItemResult {
  inputPath: string;
  outputPath?: string;
  skipped: boolean;
  reason?: string;
  beforeBytes: number;
  afterBytes: number;
}

export interface CompressOk {
  ok: true;
  kind: 'compress';
  items: CompressItemResult[];
}

export interface EncryptOk {
  ok: true;
  kind: 'encrypt';
  outputPath: string;
}

export interface DecryptOk {
  ok: true;
  kind: 'decrypt';
  outputPath: string;
}

export interface OcrOk {
  ok: true;
  kind: 'ocr';
  outputPath?: string;
  recognizedPages: number;
  skippedPages: number;
  totalChars: number;
  beforeBytes: number;
  afterBytes: number;
  noWorkReason?: string;
}

export interface SheetsOpenOk {
  ok: true;
  kind: 'sheets-open';
  path: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  sourceFormat: SheetSourceFormat;
  csvEncoding?: CsvEncoding;
  unsupportedFeatures: string[];
  workbook: UniverWorkbookData;
}

export interface SheetsSerializeOk {
  ok: true;
  kind: 'sheets-serialize';
  bytes: Uint8Array;
}

export interface WordOpenOk {
  ok: true;
  kind: 'word-open';
  path: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  sourceFormat: WordSourceFormat;
  textEncoding?: WordTextEncoding;
  unsupportedFeatures: string[];
  ast: KaijuanDocAst;
  html: string;
}

export interface WordSerializeOk {
  ok: true;
  kind: 'word-serialize';
  bytes: Uint8Array;
  ast: KaijuanDocAst;
}

export interface JobFailed {
  ok: false;
  cancelled?: boolean;
  error: string;
}

export type JobResult =
  | SmokeOk
  | MergeOk
  | SplitOk
  | PdfToImagesOk
  | ImagesToPdfOk
  | CompressOk
  | EncryptOk
  | DecryptOk
  | OcrOk
  | SheetsOpenOk
  | SheetsSerializeOk
  | WordOpenOk
  | WordSerializeOk
  | JobFailed;

/** 主进程 ↔ 任务进程内部通信信封。 */
export type JobParentMessage =
  | { type: 'start'; request: JobRequest }
  | { type: 'cancel' };

export type JobChildMessage =
  | { type: 'progress'; progress: JobProgress }
  | { type: 'partial-file'; path: string }
  | { type: 'result'; result: JobResult };
