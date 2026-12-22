// 崩溃恢复副本管理单测：写、列、删与损坏元数据隔离。
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlankWorkbookData } from '../shared/sheets.ts';
import { createBlankWordAst } from '../shared/word.ts';
import {
  listRecoverySnapshots,
  readSheetRecoveryWorkbook,
  readWordRecoveryPayload,
  removeRecoverySnapshot,
  writeRecoverySnapshot,
  writeSheetRecoverySnapshot,
  writeWordRecoverySnapshot,
} from './recovery.ts';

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

  it('支持表格 gzip JSON 恢复副本写入、列出、还原与成对清理', () => {
    const dir = tmpDir();
    const wb = createBlankWorkbookData('sheet-rec-1', '预算.xlsx');
    wb.sheets.sheet_0!.cellData = { 0: { 0: { v: '研发预算', t: 1 }, 1: { v: 98000, t: 2 } } };

    const snap = writeSheetRecoverySnapshot(
      dir,
      {
        docId: 'sheet-rec-1',
        kind: 'sheets',
        originalPath: 'C:\\预算.xlsx',
        name: '预算.xlsx',
        savedAt: 500,
        structuralEdit: false,
        sourceFormat: 'xlsx',
      },
      wb,
    );

    expect(snap.backupPath.endsWith('.sheet.gz')).toBe(true);
    const list = listRecoverySnapshots(dir);
    expect(list).toHaveLength(1);
    expect(list[0]?.kind).toBe('sheets');
    const restored = readSheetRecoveryWorkbook(list[0]!.backupPath);
    expect(restored.sheets.sheet_0?.cellData[0]?.[0]?.v).toBe('研发预算');
    expect(restored.sheets.sheet_0?.cellData[0]?.[1]?.v).toBe(98000);

    removeRecoverySnapshot(dir, 'sheet-rec-1');
    expect(existsSync(snap.backupPath)).toBe(false);
    expect(listRecoverySnapshots(dir)).toEqual([]);
  });

  it('支持文字文档 gzip 恢复副本（.doc.gz）写入、列出、还原与成对清理', () => {
    const dir = tmpDir();
    const ast = createBlankWordAst();
    ast.headerText = '恢复页眉';
    const snap = writeWordRecoverySnapshot(
      dir,
      {
        docId: 'word-rec-1',
        kind: 'word',
        originalPath: 'C:\\报告.docx',
        name: '报告.docx',
        savedAt: 600,
        structuralEdit: false,
        wordFormat: 'docx',
      },
      { html: '<p>未保存文字内容</p>', ast },
    );

    expect(snap.backupPath.endsWith('.doc.gz')).toBe(true);
    const list = listRecoverySnapshots(dir);
    expect(list).toHaveLength(1);
    expect(list[0]?.kind).toBe('word');
    const restored = readWordRecoveryPayload(list[0]!.backupPath);
    expect(restored.html).toBe('<p>未保存文字内容</p>');
    expect(restored.ast.headerText).toBe('恢复页眉');

    removeRecoverySnapshot(dir, 'word-rec-1');
    expect(existsSync(snap.backupPath)).toBe(false);
    expect(listRecoverySnapshots(dir)).toEqual([]);
  });
});
