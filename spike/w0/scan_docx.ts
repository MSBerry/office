/**
 * W0 #5 原型：.docx / .docm 加密、损坏与未支持 OOXML 特性精准探测器（基于 fflate）。
 */
import { unzipSync } from 'fflate';

export interface DocxScanResult {
  kind: 'ok' | 'encrypted' | 'corrupt';
  features: string[];
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasOle2Magic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

export function scanDocxBytes(bytes: Uint8Array): DocxScanResult {
  if (hasOle2Magic(bytes)) {
    return { kind: 'encrypted', features: [] };
  }
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return { kind: 'corrupt', features: [] };
  }

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (f) => {
        const lower = f.name.toLowerCase();
        return (
          lower === 'word/document.xml' ||
          lower === 'word/comments.xml' ||
          lower.startsWith('word/diagrams/') ||
          lower.endsWith('vbaproject.bin')
        );
      },
    });
  } catch {
    return { kind: 'corrupt', features: [] };
  }

  // 同时检查全量目录列表（仅解目录不含内容开销极低）以确认必须存在 word/document.xml
  const names = Object.keys(entries).map((n) => n.toLowerCase());
  const docKey = Object.keys(entries).find((n) => n.toLowerCase() === 'word/document.xml');
  if (!docKey) {
    return { kind: 'corrupt', features: [] };
  }

  const features: string[] = [];
  if (names.some((n) => n === 'word/comments.xml')) {
    features.push('批注');
  }
  if (names.some((n) => n.startsWith('word/diagrams/'))) {
    features.push('SmartArt 图形');
  }
  if (names.some((n) => n.endsWith('vbaproject.bin'))) {
    features.push('VBA 宏');
  }

  const docXml = new TextDecoder('utf-8', { fatal: false }).decode(entries[docKey]);
  if (/<w:(?:ins|del)\b/i.test(docXml)) {
    features.push('审阅修订');
  }
  if (/<m:oMath(?:Para)?\b/i.test(docXml)) {
    features.push('数学公式');
  }
  if (/<w:txbxContent\b/i.test(docXml)) {
    features.push('文本框');
  }

  return { kind: 'ok', features };
}
