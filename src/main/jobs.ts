import { app, utilityProcess } from 'electron';
import { join } from 'node:path';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * 派一个任务给独立的任务进程，拿到结果就把它杀掉。
 * 任务进程崩溃或超时只让这一个任务失败（设计 §8），不影响主进程和已打开的文档。
 */
export function runJob(request: JobRequest, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<JobResult> {
  return new Promise((resolve) => {
    // jobs.cjs 和 index.cjs 是同一次构建的两个产物，都在 out/main 下；
    // 打包后字体由 extraResources 放到 resources/fonts/，显式传 KAIJUAN_FONT_DIR 给任务进程。
    const env: NodeJS.ProcessEnv = app.isPackaged
      ? { ...process.env, KAIJUAN_FONT_DIR: join(process.resourcesPath, 'fonts') }
      : process.env;
    const child = utilityProcess.fork(join(__dirname, 'jobs.cjs'), [], {
      serviceName: `kaijuan-${request.kind}`,
      env,
    });
    let settled = false;
    const finish = (result: JobResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: `任务 ${request.kind} 超过 ${timeoutMs} ms 没有返回` }),
      timeoutMs,
    );
    // postMessage 要等进程真的起来，所以挂在 spawn 上
    child.on('spawn', () => child.postMessage(request));
    child.on('message', (message) => finish(message as JobResult));
    child.on('exit', (code) => finish({ ok: false, error: `任务进程退出码 ${code}` }));
  });
}
