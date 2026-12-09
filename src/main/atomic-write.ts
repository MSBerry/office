// 原子保存（设计 §6）：先写同目录临时文件并 fsync，写完再改名覆盖原文件；
// 写到一半断电原文件完好；保存前比对 mtime/size 拦住外部修改冲突；识别 Windows 文件占用（EBUSY/EPERM）。
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export interface FileStamp {
  mtimeMs: number;
  size: number;
}

export type AtomicWriteResult =
  | { ok: true; path: string; stamp: FileStamp }
  | { ok: false; reason: 'external-conflict'; currentStamp: FileStamp }
  | { ok: false; reason: 'locked'; error: string }
  | { ok: false; reason: 'io-error'; error: string };

export interface AtomicWriteOptions {
  /** 打开文档时记录的修改时间与大小；传入且 force 未开时，保存前会核对是否被外部改过。 */
  expectedStamp?: FileStamp;
  /** 用户确认「覆盖外部修改」后置为 true。 */
  force?: boolean;
  /** 测试注入用：替换底层 renameSync 以模拟 EBUSY / 崩溃。 */
  renameFn?: (oldPath: string, newPath: string) => void;
}

export function readFileStamp(path: string): FileStamp | undefined {
  if (!existsSync(path)) return undefined;
  const st = statSync(path);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

export function isLockError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
}

export function atomicWriteFile(
  targetPath: string,
  bytes: Uint8Array,
  options: AtomicWriteOptions = {},
): AtomicWriteResult {
  const { expectedStamp, force = false, renameFn = renameSync } = options;

  if (!force && expectedStamp !== undefined) {
    const currentStamp = readFileStamp(targetPath);
    if (
      currentStamp !== undefined &&
      (Math.abs(currentStamp.mtimeMs - expectedStamp.mtimeMs) > 2 || currentStamp.size !== expectedStamp.size)
    ) {
      return { ok: false, reason: 'external-conflict', currentStamp };
    }
  }

  const dir = dirname(targetPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.${basename(targetPath)}.${randomBytes(6).toString('hex')}.kaijuan-tmp`);

  let fd: number | undefined;
  try {
    fd = openSync(tmpPath, 'w');
    let offset = 0;
    while (offset < bytes.byteLength) {
      const written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
      offset += written;
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;

    renameFn(tmpPath, targetPath);
    const st = statSync(targetPath);
    return { ok: true, path: targetPath, stamp: { mtimeMs: st.mtimeMs, size: st.size } };
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // ignore close failure on error path
      }
    }
    if (existsSync(tmpPath)) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    if (isLockError(err)) {
      return { ok: false, reason: 'locked', error: message };
    }
    return { ok: false, reason: 'io-error', error: message };
  }
}
