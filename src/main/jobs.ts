import { app, utilityProcess } from 'electron';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type {
  JobChildMessage,
  JobParentMessage,
  JobProgress,
  JobRequest,
  JobResult,
} from '../shared/jobs.ts';

const DEFAULT_TIMEOUT_MS = 300_000;
const OCR_TIMEOUT_MS = 1_800_000;
const CANCEL_GRACE_MS = 1_500;

export interface RunJobOptions {
  timeoutMs?: number;
  onProgress?: (progress: JobProgress) => void;
}

const activeJobs = new Map<string, () => void>();

function cleanupPartialFiles(paths: Iterable<string>): void {
  for (const p of paths) {
    if (existsSync(p)) {
      try {
        rmSync(p, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

/** 取消一个正在运行的后台任务；若子进程未及时退出，强制终止并清理半成品。 */
export function cancelJob(jobId: string): boolean {
  const cancel = activeJobs.get(jobId);
  if (cancel === undefined) return false;
  cancel();
  return true;
}

/**
 * 派一个任务给独立的任务进程，拿到结果就把它杀掉。
 * 任务进程崩溃或超时只让这一个任务失败（设计 §8），不影响主进程和已打开的文档。
 */
export function runJob(request: JobRequest, options: RunJobOptions | number = {}): Promise<JobResult> {
  const resolved: RunJobOptions = typeof options === 'number' ? { timeoutMs: options } : options;
  const timeoutMs = resolved.timeoutMs ?? (request.kind === 'ocr' ? OCR_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  const jobId = 'jobId' in request ? request.jobId : undefined;

  return new Promise((resolve) => {
    // jobs.cjs 和 index.cjs 是同一次构建的两个产物，都在 out/main 下；
    // 打包后字体与 qpdf 由 extraResources 放到 resources/，显式传环境变量给任务进程。
    const env: NodeJS.ProcessEnv = app.isPackaged
      ? {
          ...process.env,
          KAIJUAN_FONT_DIR: join(process.resourcesPath, 'fonts'),
          KAIJUAN_QPDF_DIR: join(process.resourcesPath, 'qpdf'),
          KAIJUAN_OCR_DIR: join(process.resourcesPath, 'ocr'),
        }
      : process.env;
    const child = utilityProcess.fork(join(__dirname, 'jobs.cjs'), [], {
      serviceName: `kaijuan-${request.kind}`,
      env,
    });

    const partialFiles = new Set<string>();
    let settled = false;
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: JobResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (cancelTimer !== undefined) clearTimeout(cancelTimer);
      if (jobId !== undefined) activeJobs.delete(jobId);
      if (!result.ok) {
        cleanupPartialFiles(partialFiles);
      }
      child.kill();
      resolve(result);
    };

    if (jobId !== undefined) {
      activeJobs.set(jobId, () => {
        if (settled) return;
        try {
          child.postMessage({ type: 'cancel' } satisfies JobParentMessage);
        } catch {
          // child might already be exiting
        }
        cancelTimer = setTimeout(() => {
          finish({ ok: false, cancelled: true, error: '任务已取消' });
        }, CANCEL_GRACE_MS);
      });
    }

    const timer = setTimeout(
      () => finish({ ok: false, error: `任务 ${request.kind} 超过 ${timeoutMs} ms 没有返回` }),
      timeoutMs,
    );

    // postMessage 要等进程真的起来，所以挂在 spawn 上
    child.on('spawn', () => {
      child.postMessage({ type: 'start', request } satisfies JobParentMessage);
    });

    child.on('message', (raw) => {
      const msg = raw as JobChildMessage | JobResult;
      if (typeof msg === 'object' && msg !== null && 'type' in msg) {
        if (msg.type === 'progress') {
          resolved.onProgress?.(msg.progress);
          return;
        }
        if (msg.type === 'partial-file') {
          partialFiles.add(msg.path);
          return;
        }
        if (msg.type === 'result') {
          finish(msg.result);
          return;
        }
      }
      // 兼容旧版直接发 JobResult 的格式
      finish(msg as JobResult);
    });

    child.on('exit', (code) => finish({ ok: false, error: `任务进程退出码 ${code}` }));
  });
}
