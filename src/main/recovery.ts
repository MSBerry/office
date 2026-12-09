// 崩溃恢复副本管理（设计 §6）：有未保存改动的文档每 3 分钟写一份恢复副本到 userData/recovery/，
// 正常保存或放弃关闭后删掉；下次启动发现遗留副本时提示用户恢复。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFile } from './atomic-write.ts';

export interface RecoveryMeta {
  docId: string;
  originalPath: string;
  name: string;
  savedAt: number;
  structuralEdit: boolean;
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
  const backupPath = join(recoveryDir, `${id}.pdf`);
  const metaPath = join(recoveryDir, `${id}.json`);
  const pdfRes = atomicWriteFile(backupPath, bytes, { force: true });
  if (!pdfRes.ok) throw new Error(`写入恢复副本失败：${pdfRes.reason}`);
  const metaRes = atomicWriteFile(metaPath, Buffer.from(JSON.stringify(meta, null, 2), 'utf8'), { force: true });
  if (!metaRes.ok) throw new Error(`写入恢复元数据失败：${metaRes.reason}`);
  return { ...meta, backupPath };
}

export function removeRecoverySnapshot(recoveryDir: string, docId: string): void {
  const id = safeId(docId);
  for (const ext of ['.pdf', '.json']) {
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
    const backupPath = join(recoveryDir, `${id}.pdf`);
    if (!existsSync(backupPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as RecoveryMeta;
      if (typeof meta.docId === 'string' && typeof meta.originalPath === 'string') {
        results.push({ ...meta, backupPath });
      }
    } catch {
      // 跳过损坏的元数据文件
    }
  }
  return results.sort((a, b) => b.savedAt - a.savedAt);
}
