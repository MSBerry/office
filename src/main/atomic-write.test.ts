// 原子保存单测：钉住正常覆盖、外部修改冲突拦截、文件被占用时不损原文件也不留临时文件。
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atomicWriteFile, readFileStamp } from './atomic-write.ts';

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'kaijuan-atomic-'));
}

describe('原子保存', () => {
  // 钉住正常覆盖写且不残留临时文件
  it('原子覆盖原文件并清理临时文件', () => {
    const dir = tmpDir();
    const file = join(dir, 'doc.pdf');
    writeFileSync(file, 'old-content');
    const stamp = readFileStamp(file);

    const res = atomicWriteFile(file, Buffer.from('new-content'), { expectedStamp: stamp });
    expect(res.ok).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('new-content');
    expect(readdirSync(dir)).toEqual(['doc.pdf']);
  });

  // 钉住打开后文件被外部改过时必须拦截，不能静默覆盖
  it('检测到外部修改时拒绝覆盖并保留原文件', () => {
    const dir = tmpDir();
    const file = join(dir, 'doc.pdf');
    writeFileSync(file, 'v1');
    const openedStamp = readFileStamp(file)!;

    // 模拟外部程序改动了文件大小
    writeFileSync(file, 'v2-modified-externally');
    const blocked = atomicWriteFile(file, Buffer.from('my-edits'), { expectedStamp: openedStamp });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toBe('external-conflict');
    expect(readFileSync(file, 'utf8')).toBe('v2-modified-externally');

    // 用户选择强制覆盖后成功
    const forced = atomicWriteFile(file, Buffer.from('my-edits'), { expectedStamp: openedStamp, force: true });
    expect(forced.ok).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('my-edits');
  });

  // 钉住 rename 时遇到 EBUSY（文件被占用）：返回 locked，原文件不受损且无残留临时文件
  it('原文件被占用（EBUSY）时返回 locked 且不损原文件、不留临时文件', () => {
    const dir = tmpDir();
    const file = join(dir, 'locked.pdf');
    writeFileSync(file, 'intact-original');

    const res = atomicWriteFile(file, Buffer.from('replacement'), {
      renameFn: () => {
        const err = new Error('resource busy') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe('locked');
    expect(readFileSync(file, 'utf8')).toBe('intact-original');
    expect(readdirSync(dir)).toEqual(['locked.pdf']);
  });
});
