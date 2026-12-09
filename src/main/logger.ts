import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 5;

export interface Logger {
  info(message: string): void;
  error(message: string, cause?: unknown): void;
}

/**
 * 当前日志满了就 kaijuan.log → .1，.1 → .2 ……，最旧的删掉。
 *
 * ⚠️ 设计 §8：日志里只写得下「发生了什么」和文件路径。
 * 文件内容、识别出的文字、密码一律不许进来。
 */
export function rotateIfNeeded(dir: string, maxBytes = MAX_BYTES, maxFiles = MAX_FILES): void {
  const current = join(dir, 'kaijuan.log');
  if (!existsSync(current) || statSync(current).size < maxBytes) return;

  const oldest = join(dir, `kaijuan.log.${maxFiles - 1}`);
  if (existsSync(oldest)) rmSync(oldest);
  for (let i = maxFiles - 2; i >= 1; i--) {
    const from = join(dir, `kaijuan.log.${i}`);
    if (existsSync(from)) renameSync(from, join(dir, `kaijuan.log.${i + 1}`));
  }
  renameSync(current, join(dir, 'kaijuan.log.1'));
}

export function createLogger(dir: string): Logger {
  mkdirSync(dir, { recursive: true });
  const write = (level: string, message: string): void => {
    rotateIfNeeded(dir);
    appendFileSync(join(dir, 'kaijuan.log'), `${new Date().toISOString()} ${level} ${message}\n`, 'utf8');
  };
  return {
    info: (message) => write('INFO', message),
    error: (message, cause) => {
      const detail = cause instanceof Error ? (cause.stack ?? cause.message) : cause === undefined ? '' : String(cause);
      write('ERROR', detail === '' ? message : `${message}: ${detail}`);
    },
  };
}
