// 第 7 项：四个候选模型在 20 页合成扫描件上的字错误率和每页耗时，外加两页真实扫描件的识别结果供人看。
// ⚠️ 别把 ppu-paddle-ocr 的默认模型（PP-OCRv6 tiny）加进候选：字典只有约 6900 字，会丢生僻汉字。
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { PaddleOcrService, V5_MOBILE_MODEL, V5_SERVER_MODEL, V6_MEDIUM_MODEL, V6_SMALL_MODEL } from 'ppu-paddle-ocr';
import { cer } from './cer.ts';
import { createEngine, openPdf, outDir, SAMPLES, toArrayBuffer } from './config.ts';

// 按轻量到重量排序：先跑完三个桌面可用候选（20 页全量），最后再测超重的 v5-server。
const MODELS: Record<string, any> = {
  'v5-mobile': V5_MOBILE_MODEL, 'v6-small': V6_SMALL_MODEL, 'v6-medium': V6_MEDIUM_MODEL, 'v5-server': V5_SERVER_MODEL,
};
const SCAN_DIR = join(SAMPLES, 'scans');
const REAL_SCAN = join(SAMPLES, 'public', 'beida-rikan-1924-12-04.pdf');
const CACHE = join(homedir(), '.cache', 'ppu-paddle-ocr');
const dir = await outDir('ocr');

// 真实扫描件先用 EmbedPDF 按 300 DPI 渲染成 PNG：应用里 OCR 也是这么取图的。
const engine = await createEngine();
const realDoc = await openPdf(engine, REAL_SCAN);
const realPages = (await realDoc.pages.list()).pages.slice(0, 2);
const realPngs: Uint8Array[] = [];
for (const [i, p] of realPages.entries()) {
  const png = (await realDoc.page(p.ref).render.image({ viewport: { kind: 'scale', scale: 300 / 72 }, format: 'png' })).source.bytes;
  realPngs.push(png);
  await writeFile(join(dir, `real-p${i + 1}.png`), png);
}
await realDoc.close();
await engine.destroy();

async function modelBytes(model: Record<string, string>): Promise<number> {
  const files = await readdir(CACHE, { recursive: true });
  let total = 0;
  for (const url of [model.detection, model.recognition]) {
    const hit = files.find((f) => basename(f) === basename(url));
    if (hit) total += (await stat(join(CACHE, hit))).size;
  }
  return total;
}

// 单个模型合成件评测保护：单页超过 45 秒或整组超过 5 分钟时提前停止，避免超大 server 模型在纯 CPU 上跑上小时；
// 每跑完一个模型立即把阶段结果写入 result.json。
const MAX_SINGLE_PAGE_MS = 45_000;
const MAX_MODEL_SYNTH_MS = 300_000;

const scans = (await readdir(SCAN_DIR)).filter((f) => /^scan-\d+\.jpg$/.test(f)).sort();
const summary = [];
for (const [name, model] of Object.entries(MODELS)) {
  const service = new PaddleOcrService({ model });
  const t0 = performance.now();
  await service.initialize();
  const initMs = Math.round(performance.now() - t0);
  const pages = [];
  let stoppedEarly = false;
  const synthStart = performance.now();
  for (const f of scans) {
    const truth = await readFile(join(SCAN_DIR, f.replace('.jpg', '.txt')), 'utf8');
    const t = performance.now();
    const r = await service.recognize(toArrayBuffer(await readFile(join(SCAN_DIR, f))));
    const pageMs = Math.round(performance.now() - t);
    pages.push({ file: f, ms: pageMs, cer: cer(truth, r.text) });
    await writeFile(join(dir, `${name}-${f.replace('.jpg', '.txt')}`), r.text);
    if (pages.length < scans.length && (
      (pages.length >= 2 && pageMs >= MAX_SINGLE_PAGE_MS) ||
      performance.now() - synthStart >= MAX_MODEL_SYNTH_MS
    )) {
      stoppedEarly = true;
      break;
    }
  }
  const realStats = [];
  for (const [i, png] of realPngs.entries()) {
    const r = await service.recognize(toArrayBuffer(png));
    await writeFile(join(dir, `${name}-real-p${i + 1}.txt`), r.text);
    realStats.push({ page: i + 1, chars: r.text.length, lines: r.lines?.length ?? 0 });
  }
  await service.destroy();
  const cers = pages.map((p) => p.cer).sort((x, y) => x - y);
  const ms = pages.map((p) => p.ms).sort((x, y) => x - y);
  summary.push({
    model: name, initMs, modelBytes: await modelBytes(model),
    completedPages: pages.length, totalPages: scans.length, stoppedEarly,
    meanCer: +(cers.reduce((s, x) => s + x, 0) / cers.length).toFixed(4),
    p95Cer: +cers[Math.max(0, Math.ceil(cers.length * 0.95) - 1)].toFixed(4), maxCer: +cers[cers.length - 1].toFixed(4),
    medianMsPerPage: ms[Math.floor(ms.length / 2)], realStats, pages,
  });
  await writeFile(join(dir, 'result.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary.at(-1), (k, v) => (k === 'pages' ? undefined : v)));
}
await writeFile(join(dir, 'result.json'), JSON.stringify(summary, null, 2));
