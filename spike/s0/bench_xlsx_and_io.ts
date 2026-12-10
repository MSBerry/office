/**
 * S0 #4, #6, #7 实测脚本：
 * - #4: exceljs@4.4.0 vs @office-kit/xlsx@0.28.0 读写速度、内存、往返产物（交由 verify_roundtrip.py 用 openpyxl + WPS 独立复核）
 * - #6: GB18030 / UTF-8 BOM / UTF-8 无 BOM / TSV 编码自动识别与往返零乱码验证
 * - #7: 未支持 OOXML 特性精准探测（图表 / 透视表 / 宏 / 切片器 / 加密 / 损坏），100% 检出且普通文件 0 误报
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import iconv from 'iconv-lite';
import Papa from 'papaparse';
import { loadWorkbook, workbookToBytes } from '@office-kit/xlsx/io';
import { fromBuffer } from '@office-kit/xlsx/node';
import { unzipSync } from 'fflate';

const SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:\\tmp\\kaijuan-samples', 'sheets');
const OUT_DIR = join(SAMPLES, '_s0_out');
mkdirSync(OUT_DIR, { recursive: true });

// ───────────────────── S0 #7: 未支持 OOXML 特性探测（纯 fflate，零 jszip 依赖） ─────────────────────
interface ScanResult {
  kind: 'ok' | 'encrypted' | 'corrupt';
  features: string[];
}

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function scanXlsxBytes(bytes: Uint8Array): ScanResult {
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
  const names = Object.keys(files).map((n) => n.toLowerCase());
  if (!names.includes('[content_types].xml') || !names.some((n) => n.startsWith('xl/workbook'))) {
    return { kind: 'corrupt', features: [] };
  }

  const features = new Set<string>();
  for (const name of names) {
    if (name.startsWith('xl/charts/') || name.startsWith('xl/chartsheets/')) features.add('图表');
    if (name.startsWith('xl/pivottables/') || name.startsWith('xl/pivotcache/')) features.add('数据透视表');
    if (name === 'xl/vbaproject.bin') features.add('VBA 宏');
    if (name.startsWith('xl/slicers/') || name.startsWith('xl/timelines/')) features.add('切片器/时间线');
  }
  // 检查工作表 XML 内是否含 sparklines
  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (const name of names) {
    if (name.startsWith('xl/worksheets/sheet') && name.endsWith('.xml')) {
      const raw = files[Object.keys(files).find((k) => k.toLowerCase() === name)!];
      if (raw && decoder.decode(raw).includes('sparklineGroups')) {
        features.add('迷你图');
      }
    }
  }
  return { kind: 'ok', features: [...features] };
}

function runScanTests(): void {
  console.log('\n=== S0 #7: 未支持 OOXML 特性探测 ===');
  const expectations: Array<{ rel: string; expectKind: ScanResult['kind']; expectFeature?: string }> = [
    { rel: 'edge/with-chart.xlsx', expectKind: 'ok', expectFeature: '图表' },
    { rel: 'wps/wps-chart.xlsx', expectKind: 'ok', expectFeature: '图表' },
    { rel: 'edge/with-pivot.xlsx', expectKind: 'ok', expectFeature: '数据透视表' },
    { rel: 'edge/with-macro.xlsm', expectKind: 'ok', expectFeature: 'VBA 宏' },
    { rel: 'edge/with-slicer.xlsx', expectKind: 'ok', expectFeature: '切片器/时间线' },
    { rel: 'edge/encrypted.xlsx', expectKind: 'encrypted' },
    { rel: 'wps/wps-encrypted.xlsx', expectKind: 'encrypted' },
    { rel: 'edge/corrupt.xlsx', expectKind: 'corrupt' },
    // 普通文件必须 0 误报
    { rel: 'generated/styles-matrix.xlsx', expectKind: 'ok' },
    { rel: 'generated/formulas-suite.xlsx', expectKind: 'ok' },
    { rel: 'generated/advanced-features.xlsx', expectKind: 'ok' },
    { rel: 'generated/big-100k-formulas.xlsx', expectKind: 'ok' },
    { rel: 'wps/wps-finance.xlsx', expectKind: 'ok' },
  ];
  let pass = 0;
  for (const item of expectations) {
    const buf = new Uint8Array(readFileSync(join(SAMPLES, item.rel)));
    const res = scanXlsxBytes(buf);
    const kindOk = res.kind === item.expectKind;
    const featOk = item.expectFeature
      ? res.features.includes(item.expectFeature)
      : item.expectKind === 'ok'
        ? res.features.length === 0
        : true;
    const ok = kindOk && featOk;
    if (ok) pass++;
    console.log(
      `  [${ok ? 'PASS' : 'FAIL'}] ${item.rel.padEnd(36)} kind=${res.kind.padEnd(9)} features=[${res.features.join(', ')}]`,
    );
  }
  console.log(`S0 #7 汇总：${pass}/${expectations.length} 通过`);
}

// ───────────────────── S0 #6: 中文 CSV / TSV 编码自动识别与往返 ─────────────────────
function decodeCsvBytes(bytes: Uint8Array): { encoding: 'utf-8-bom' | 'utf-8' | 'gb18030'; text: string } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8-bom', text: new TextDecoder('utf-8').decode(bytes.subarray(3)) };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { encoding: 'utf-8', text };
  } catch {
    return { encoding: 'gb18030', text: iconv.decode(Buffer.from(bytes), 'gb18030') };
  }
}

function runCsvTests(): void {
  console.log('\n=== S0 #6: 中文 CSV/TSV 编码探测与往返 ===');
  const csvFiles = ['csv/gbk-sales.csv', 'csv/utf8-bom-sales.csv', 'csv/utf8-nobom-sales.csv', 'csv/tab-separated.tsv'];
  let baselineRows: string[][] | null = null;
  for (const rel of csvFiles) {
    const buf = new Uint8Array(readFileSync(join(SAMPLES, rel)));
    const { encoding, text } = decodeCsvBytes(buf);
    const delimiter = rel.endsWith('.tsv') ? '\t' : ',';
    const parsed = Papa.parse<string[]>(text, { delimiter, skipEmptyLines: 'greedy' });
    const rows = parsed.data;
    const hasMojibake = JSON.stringify(rows).includes('\ufffd');
    const serialized = Papa.unparse(rows, { delimiter, newline: '\r\n' });
    const reEncoded =
      encoding === 'gb18030'
        ? new Uint8Array(iconv.encode(serialized, 'gb18030'))
        : encoding === 'utf-8-bom'
          ? new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(serialized, 'utf-8')]))
          : new Uint8Array(Buffer.from(serialized, 'utf-8'));
    const reDecoded = decodeCsvBytes(reEncoded);
    const reParsed = Papa.parse<string[]>(reDecoded.text, { delimiter, skipEmptyLines: 'greedy' }).data;
    const roundtripExact = JSON.stringify(rows) === JSON.stringify(reParsed);
    let matchesGbkBaseline = true;
    if (!rel.endsWith('.tsv')) {
      if (baselineRows === null) baselineRows = rows;
      else matchesGbkBaseline = JSON.stringify(rows) === JSON.stringify(baselineRows);
    }
    const ok = !hasMojibake && roundtripExact && matchesGbkBaseline;
    console.log(
      `  [${ok ? 'PASS' : 'FAIL'}] ${rel.padEnd(28)} encoding=${encoding.padEnd(10)} rows=${rows.length} mojibake=${hasMojibake} roundtrip=${roundtripExact} sameAsBaseline=${matchesGbkBaseline}`,
    );
  }
}

// ───────────────────── S0 #4: exceljs vs @office-kit/xlsx 读写基准与产物输出 ─────────────────────
async function runXlsxBench(): Promise<void> {
  console.log('\n=== S0 #4: exceljs@4.4.0 vs @office-kit/xlsx@0.28.0 实测 ===');
  const targets = [
    'generated/styles-matrix.xlsx',
    'generated/formulas-suite.xlsx',
    'generated/advanced-features.xlsx',
    'generated/big-100k-formulas.xlsx',
    'wps/wps-finance.xlsx',
    'wps/wps-chart.xlsx',
  ];

  const rows: Array<Record<string, string | number>> = [];

  for (const rel of targets) {
    const srcPath = join(SAMPLES, rel);
    const raw = readFileSync(srcPath);
    const baseName = rel.replace(/[\\/]/g, '__').replace(/\.xlsx$/, '');

    // 1. exceljs（已于 S0 淘汰，仅在临时装有 exceljs 时复跑对比）
    let ejsReadMs = -1;
    let ejsWriteMs = -1;
    let ejsOutBytes = 0;
    let ejsErr = 'skipped (eliminated in S0)';
    try {
      const modName = 'exceljs';
      const mod = (await import(modName)) as { default: { Workbook: new () => { xlsx: { load(b: Buffer): Promise<void>; writeBuffer(): Promise<ArrayBuffer> } } } };
      const wb = new mod.default.Workbook();
      const t0 = performance.now();
      await wb.xlsx.load(raw);
      ejsReadMs = Math.round(performance.now() - t0);
      const t1 = performance.now();
      const outBuf = await wb.xlsx.writeBuffer();
      ejsWriteMs = Math.round(performance.now() - t1);
      ejsOutBytes = outBuf.byteLength;
      ejsErr = 'OK';
      writeFileSync(join(OUT_DIR, `exceljs__${baseName}.xlsx`), Buffer.from(outBuf));
    } catch (e) {
      if (ejsErr === 'skipped (eliminated in S0)') {
        const msg = e instanceof Error ? e.message : String(e);
        if (!msg.includes('Cannot find package')) ejsErr = msg;
      }
    }

    // 2. @office-kit/xlsx
    let okReadMs = -1;
    let okWriteMs = -1;
    let okOutBytes = 0;
    let okErr = '';
    try {
      const t0 = performance.now();
      const wb = await loadWorkbook(fromBuffer(raw));
      okReadMs = Math.round(performance.now() - t0);
      const t1 = performance.now();
      const outBytes = await workbookToBytes(wb);
      okWriteMs = Math.round(performance.now() - t1);
      okOutBytes = outBytes.byteLength;
      writeFileSync(join(OUT_DIR, `officekit__${baseName}.xlsx`), outBytes);
    } catch (e) {
      okErr = e instanceof Error ? e.message : String(e);
    }

    rows.push({
      file: rel,
      srcKB: Math.round(raw.byteLength / 1024),
      ejsReadMs,
      ejsWriteMs,
      ejsOutKB: Math.round(ejsOutBytes / 1024),
      ejsErr: ejsErr || 'OK',
      okReadMs,
      okWriteMs,
      okOutKB: Math.round(okOutBytes / 1024),
      okErr: okErr || 'OK',
    });
  }

  console.table(rows);
  writeFileSync(join(OUT_DIR, 'bench_xlsx_summary.json'), JSON.stringify(rows, null, 2), 'utf8');
}

runScanTests();
runCsvTests();
await runXlsxBench();
