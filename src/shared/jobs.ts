// 任务协议：运行在独立 utilityProcess 里的重活（smoke / merge / split；后续 M4/M5 再加 ocr / compress / encrypt）。
import type { SplitPart } from './split-plan.ts';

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

export type JobRequest = SmokeRequest | MergeRequest | SplitRequest;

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

export interface JobFailed {
  ok: false;
  cancelled?: boolean;
  error: string;
}

export type JobResult = SmokeOk | MergeOk | SplitOk | JobFailed;

/** 主进程 ↔ 任务进程内部通信信封。 */
export type JobParentMessage =
  | { type: 'start'; request: JobRequest }
  | { type: 'cancel' };

export type JobChildMessage =
  | { type: 'progress'; progress: JobProgress }
  | { type: 'partial-file'; path: string }
  | { type: 'result'; result: JobResult };
