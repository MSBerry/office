// 崩溃恢复副本管理（设计 §6 & 第二期 §5）：有未保存改动的 PDF / 表格每 3 分钟写一份恢复副本到 userData/recovery/，
// 正常保存或放弃关闭后删掉；下次启动发现遗留副本时提示用户恢复。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { CsvEncoding, SheetSourceFormat, UniverWorkbookData } from '../shared/sheets.ts';
import type { KaijuanDocAst, WordSourceFormat, WordTextEncoding } from '../shared/word.ts';
import { atomicWriteFile } from './atomic-write.ts';

export interface RecoveryMeta {
  docId: string;
  kind?: 'pdf' | 'sheets' | 'word';
  originalPath: string;
  name: string;
  savedAt: number;
  structuralEdit: boolean;
  untitled?: boolean;
  sourceFormat?: SheetSourceFormat;
  csvEncoding?: CsvEncoding;
  wordFormat?: WordSourceFormat;
  textEncoding?: WordTextEncoding;
}

export interface WordRecoveryPayload {
  html: string;
  ast: KaijuanDocAst;
}

export interface RecoverySnapshot extends RecoveryMeta {
  backupPath: string;
}

function safeId(docId: string): string {
  return docId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

export function writeRecoverySnapshot(
  recoveryDir: string,
  meta: RecoveryMeta,
  bytes: Uint8Array,
): RecoverySnapshot {
  mkdirSync(recoveryDir, { recursive: true });
  const id = safeId(meta.docId);
  const normalizedMeta: RecoveryMeta = { ...meta, kind: 'pdf' };
  const backupPath = join(recoveryDir, `${id}.pdf`);
  const metaPath = join(recoveryDir, `${id}.json`);
  const pdfRes = atomicWriteFile(backupPath, bytes, { force: true });
  if (!pdfRes.ok) throw new Error(`写入恢复副本失败：${pdfRes.reason}`);
  const metaRes = atomicWriteFile(metaPath, Buffer.from(JSON.stringify(normalizedMeta, null, 2), 'utf8'), {
    force: true,
  });
  if (!metaRes.ok) throw new Error(`写入恢复元数据失败：${metaRes.reason}`);
  return { ...normalizedMeta, backupPath };
}

export function writeSheetRecoverySnapshot(
  recoveryDir: string,
  meta: RecoveryMeta,
  workbook: UniverWorkbookData,
): RecoverySnapshot {
  mkdirSync(recoveryDir, { recursive: true });
  const id = safeId(meta.docId);
  const normalizedMeta: RecoveryMeta = { ...meta, kind: 'sheets' };
  const backupPath = join(recoveryDir, `${id}.sheet.gz`);
  const metaPath = join(recoveryDir, `${id}.json`);
  const compressed = gzipSync(Buffer.from(JSON.stringify(workbook), 'utf8'));
  const gzRes = atomicWriteFile(backupPath, new Uint8Array(compressed), { force: true });
  if (!gzRes.ok) throw new Error(`写入表格恢复副本失败：${gzRes.reason}`);
  const metaRes = atomicWriteFile(metaPath, Buffer.from(JSON.stringify(normalizedMeta, null, 2), 'utf8'), {
    force: true,
  });
  if (!metaRes.ok) throw new Error(`写入表格恢复元数据失败：${metaRes.reason}`);
  return { ...normalizedMeta, backupPath };
}

export function readSheetRecoveryWorkbook(backupPath: string): UniverWorkbookData {
  const compressed = readFileSync(backupPath);
  const jsonText = gunzipSync(compressed).toString('utf8');
  return JSON.parse(jsonText) as UniverWorkbookData;
}

export function writeWordRecoverySnapshot(
  recoveryDir: string,
  meta: RecoveryMeta,
  payload: WordRecoveryPayload,
): RecoverySnapshot {
  mkdirSync(recoveryDir, { recursive: true });
  const id = safeId(meta.docId);
  const normalizedMeta: RecoveryMeta = { ...meta, kind: 'word' };
  const backupPath = join(recoveryDir, `${id}.doc.gz`);
  const metaPath = join(recoveryDir, `${id}.json`);
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const gzRes = atomicWriteFile(backupPath, new Uint8Array(compressed), { force: true });
  if (!gzRes.ok) throw new Error(`写入文字恢复副本失败：${gzRes.reason}`);
  const metaRes = atomicWriteFile(metaPath, Buffer.from(JSON.stringify(normalizedMeta, null, 2), 'utf8'), {
    force: true,
  });
  if (!metaRes.ok) throw new Error(`写入文字恢复元数据失败：${metaRes.reason}`);
  return { ...normalizedMeta, backupPath };
}

export function readWordRecoveryPayload(backupPath: string): WordRecoveryPayload {
  const compressed = readFileSync(backupPath);
  const jsonText = gunzipSync(compressed).toString('utf8');
  return JSON.parse(jsonText) as WordRecoveryPayload;
}

export function removeRecoverySnapshot(recoveryDir: string, docId: string): void {
  const id = safeId(docId);
  for (const ext of ['.pdf', '.sheet.gz', '.doc.gz', '.json']) {
    const p = join(recoveryDir, `${id}${ext}`);
    if (existsSync(p)) {
      try {
        rmSync(p, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

export function listRecoverySnapshots(recoveryDir: string): RecoverySnapshot[] {
  if (!existsSync(recoveryDir)) return [];
  const results: RecoverySnapshot[] = [];
  for (const file of readdirSync(recoveryDir)) {
    if (!file.endsWith('.json')) continue;
    const metaPath = join(recoveryDir, file);
    const id = file.slice(0, -'.json'.length);
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as RecoveryMeta;
      if (typeof meta.docId !== 'string' || typeof meta.originalPath !== 'string') continue;
      const kind = meta.kind === 'sheets' ? 'sheets' : meta.kind === 'word' ? 'word' : 'pdf';
      const backupPath = join(
        recoveryDir,
        kind === 'sheets' ? `${id}.sheet.gz` : kind === 'word' ? `${id}.doc.gz` : `${id}.pdf`,
      );
      if (!existsSync(backupPath)) continue;
      results.push({ ...meta, kind, backupPath });
    } catch {
      // 跳过损坏的元数据文件
    }
  }
  return results.sort((a, b) => b.savedAt - a.savedAt);
}
