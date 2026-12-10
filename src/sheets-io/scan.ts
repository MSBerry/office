/**
 * OOXML 预检与未支持特性探测（纯 fflate，零 jszip 依赖）。
 * 精准识别加密 OLE2、损坏文件，以及图表 / 数据透视表 / VBA 宏 / 切片器 / 迷你图。
 */
import { unzipSync } from 'fflate';
import type { SheetScanResult } from './types.ts';

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

export function scanXlsxBytes(bytes: Uint8Array): SheetScanResult {
  if (bytes.length >= 8 && OLE2_MAGIC.every((b, i) => bytes[i] === b)) {
    return { kind: 'encrypted', features: ['加密保护或旧版 OLE2 容器'] };
  }
  if (bytes.length < 4 || !ZIP_MAGIC.every((b, i) => bytes[i] === b)) {
    return { kind: 'corrupt', features: [] };
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return { kind: 'corrupt', features: [] };
  }

  const lowerToKey = new Map<string, string>();
  for (const k of Object.keys(files)) {
    lowerToKey.set(k.toLowerCase(), k);
  }

  const hasContentTypes = lowerToKey.has('[content_types].xml');
  const hasWorkbook = [...lowerToKey.keys()].some((n) => n.startsWith('xl/workbook'));
  if (!hasContentTypes || !hasWorkbook) {
    return { kind: 'corrupt', features: [] };
  }

  const features = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (const [lower, origKey] of lowerToKey.entries()) {
    if (lower.startsWith('xl/charts/') || lower.startsWith('xl/chartsheets/')) {
      features.add('图表');
    }
    if (lower.startsWith('xl/pivottables/') || lower.startsWith('xl/pivotcache/')) {
      features.add('数据透视表');
    }
    if (lower === 'xl/vbaproject.bin') {
      features.add('VBA 宏');
    }
    if (lower.startsWith('xl/slicers/') || lower.startsWith('xl/timelines/')) {
      features.add('切片器/时间线');
    }
    if (lower.startsWith('xl/worksheets/sheet') && lower.endsWith('.xml')) {
      const raw = files[origKey];
      if (raw !== undefined && decoder.decode(raw).includes('sparklineGroups')) {
        features.add('迷你图');
      }
    }
  }

  return { kind: 'ok', features: [...features] };
}
