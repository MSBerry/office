// 日志轮转写错的后果是日志把磁盘吃满，或者排查时发现历史被覆盖了。
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_FILES, createLogger, rotateIfNeeded } from './logger.ts';

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'kaijuan-log-'));
}

describe('日志轮转', () => {
  // 钉住没到上限不要乱动文件
  it('没到上限不轮转', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'kaijuan.log'), 'x'.repeat(10), 'utf8');
    rotateIfNeeded(dir, 1000);
    expect(existsSync(join(dir, 'kaijuan.log.1'))).toBe(false);
  });

  // 钉住到了上限就把当前文件改名成 .1
  it('到上限后当前文件变成 .1', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'kaijuan.log'), 'y'.repeat(100), 'utf8');
    rotateIfNeeded(dir, 50);
    expect(readFileSync(join(dir, 'kaijuan.log.1'), 'utf8')).toBe('y'.repeat(100));
    expect(existsSync(join(dir, 'kaijuan.log'))).toBe(false);
  });

  // 钉住历史依次后移，且最旧的那个被删掉——别无限堆积
  it('历史依次后移且最旧的被删', () => {
    const dir = tmp();
    for (let i = 1; i < MAX_FILES; i++) writeFileSync(join(dir, `kaijuan.log.${i}`), `old${i}`, 'utf8');
    writeFileSync(join(dir, 'kaijuan.log'), 'z'.repeat(100), 'utf8');
    rotateIfNeeded(dir, 50);
    expect(readFileSync(join(dir, 'kaijuan.log.1'), 'utf8')).toBe('z'.repeat(100));
    expect(readFileSync(join(dir, 'kaijuan.log.2'), 'utf8')).toBe('old1');
    // 轮转后原 kaijuan.log 变成了 .1，新 kaijuan.log 尚未写入，所以目录里留 MAX_FILES - 1 个历史文件
    expect(readdirSync(dir)).toHaveLength(MAX_FILES - 1);
    expect(existsSync(join(dir, `kaijuan.log.${MAX_FILES}`))).toBe(false);
  });

  // 钉住目录不存在时自己建，别让第一条日志就把程序搞崩
  it('目录不存在时自动建好并能写入', () => {
    const dir = join(tmp(), 'nested', 'logs');
    createLogger(dir).info('第一条');
    expect(readFileSync(join(dir, 'kaijuan.log'), 'utf8')).toContain('INFO 第一条');
  });

  // 钉住异常被记成可读的一行，而不是 [object Object]
  it('异常记下堆栈', () => {
    const dir = tmp();
    createLogger(dir).error('打开失败', new Error('文件被占用'));
    const text = readFileSync(join(dir, 'kaijuan.log'), 'utf8');
    expect(text).toContain('ERROR 打开失败');
    expect(text).toContain('文件被占用');
  });
});
