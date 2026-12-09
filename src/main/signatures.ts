// 本地签名图案库（设计 §7.3）：存本机 userData/signatures/，绝不上传；支持列表、新增与删除。
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFile } from './atomic-write.ts';

export interface SignatureRecord {
  id: string;
  name: string;
  createdAt: number;
  /** data:image/png;base64,... 供前端缩略图展示与直接放置。 */
  pngBase64: string;
}

interface StoredSignatureIndexItem {
  id: string;
  name: string;
  createdAt: number;
}

function indexPath(dir: string): string {
  return join(dir, 'index.json');
}

function pngPath(dir: string, id: string): string {
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(dir, `${safe}.png`);
}

function readIndex(dir: string): StoredSignatureIndexItem[] {
  const p = indexPath(dir);
  if (!existsSync(p)) return [];
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredSignatureIndexItem =>
        typeof item?.id === 'string' && typeof item?.name === 'string' && typeof item?.createdAt === 'number',
    );
  } catch {
    return [];
  }
}

function writeIndex(dir: string, items: StoredSignatureIndexItem[]): void {
  mkdirSync(dir, { recursive: true });
  const res = atomicWriteFile(indexPath(dir), Buffer.from(JSON.stringify(items, null, 2), 'utf8'), { force: true });
  if (!res.ok) throw new Error(`写入签名索引失败：${res.reason}`);
}

export function listSignatures(dir: string): SignatureRecord[] {
  const items = readIndex(dir);
  const out: SignatureRecord[] = [];
  for (const item of items) {
    const file = pngPath(dir, item.id);
    if (!existsSync(file)) continue;
    try {
      const pngBase64 = readFileSync(file).toString('base64');
      out.push({ ...item, pngBase64 });
    } catch {
      // 跳过损坏文件
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

export function saveSignature(dir: string, name: string, pngBytes: Uint8Array): SignatureRecord {
  mkdirSync(dir, { recursive: true });
  const id = `sig-${randomUUID().slice(0, 12)}`;
  const cleanName = name.trim() === '' ? '我的签名' : name.trim().slice(0, 40);
  const file = pngPath(dir, id);
  const res = atomicWriteFile(file, pngBytes, { force: true });
  if (!res.ok) throw new Error(`保存签名图片失败：${res.reason}`);
  const record: StoredSignatureIndexItem = { id, name: cleanName, createdAt: Date.now() };
  const items = [record, ...readIndex(dir)];
  writeIndex(dir, items);
  return { ...record, pngBase64: Buffer.from(pngBytes).toString('base64') };
}

export function deleteSignature(dir: string, id: string): SignatureRecord[] {
  const items = readIndex(dir).filter((item) => item.id !== id);
  writeIndex(dir, items);
  const file = pngPath(dir, id);
  if (existsSync(file)) {
    try {
      rmSync(file, { force: true });
    } catch {
      // best-effort cleanup
    }
  }
  return listSignatures(dir);
}
