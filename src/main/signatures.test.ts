// 本地签名库持久化（保存、列出、删除与损坏索引容错）单测。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteSignature, listSignatures, saveSignature } from './signatures.ts';

describe('本地签名库', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kaijuan-sig-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // 钉住保存的签名可跨次读取、删除后连同 PNG 文件一起移除
  it('支持保存、读取与删除本地签名图案', () => {
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const saved = saveSignature(dir, '张三手写', fakePng);
    expect(saved.name).toBe('张三手写');

    const listed = listSignatures(dir);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(saved.id);
    expect(Buffer.from(listed[0]!.pngBase64, 'base64')).toEqual(Buffer.from(fakePng));

    const afterDelete = deleteSignature(dir, saved.id);
    expect(afterDelete).toHaveLength(0);
  });

  // 钉住损坏的索引文件不会导致应用启动或打开签名框崩溃
  it('索引 JSON 损坏时安全返回空列表', () => {
    writeFileSync(join(dir, 'index.json'), '{bad json');
    expect(listSignatures(dir)).toEqual([]);
  });
});
