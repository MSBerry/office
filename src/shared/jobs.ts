// 任务协议。M1a 只有 smoke 一种，M4/M5 再加 ocr / compress / encrypt / merge。
export interface SmokeRequest {
  kind: 'smoke';
}

export type JobRequest = SmokeRequest;

export interface SmokeOk {
  ok: true;
  pageCount: number;
  pngBytes: number;
  fontBytes: number;
  ms: number;
}

export interface JobFailed {
  ok: false;
  error: string;
}

export type JobResult = SmokeOk | JobFailed;
