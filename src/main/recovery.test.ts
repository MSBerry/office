// 崩溃恢复副本管理单测：写、列、删与损坏元数据隔离。
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listRecoverySnapshots, removeRecoverySnapshot, writeRecoverySnapshot } from './recovery.ts';

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'kaijuan-recovery-'));
}

describe('崩溃恢复副本', () => {
  // 钉住写入后可按最新时间倒序列出，删除后成对清理 .pdf 与 .json
  it('写入、列出并成对清理恢复副本', () => {
    const dir = tmpDir();
    const s1 = writeRecoverySnapshot(
      dir,
      { docId: 'doc-1', originalPath: 'C:\\a.pdf', name: 'a.pdf', savedAt: 100, structuralEdit: true },
      Buffer.from('%PDF-a'),
    );
    writeRecoverySnapshot(
      dir,
      { docId: 'doc-2', originalPath: 'C:\\b.pdf', name: 'b.pdf', savedAt: 200, structuralEdit: false },
      Buffer.from('%PDF-b'),
    );

    const list = listRecoverySnapshots(dir);
    expect(list.map((s) => s.docId)).toEqual(['doc-2', 'doc-1']);
    expect(readFileSync(s1.backupPath, 'utf8')).toBe('%PDF-a');

    removeRecoverySnapshot(dir, 'doc-1');
    expect(existsSync(s1.backupPath)).toBe(false);
    expect(listRecoverySnapshots(dir).map((s) => s.docId)).toEqual(['doc-2']);
  });

  // 钉住损坏的 JSON 或缺少 .pdf 的半成品不会导致启动列出崩溃
  it('忽略损坏元数据或缺少 PDF 的孤立条目', () => {
    const dir = tmpDir();
    writeFileSync(join(dir, 'broken.json'), '{bad json');
    writeFileSync(join(dir, 'broken.pdf'), '%PDF');
    writeFileSync(join(dir, 'orphan.json'), JSON.stringify({ docId: 'o', originalPath: 'C:\\o.pdf', name: 'o.pdf', savedAt: 1, structuralEdit: false }));
    expect(listRecoverySnapshots(dir)).toEqual([]);
  });
});
