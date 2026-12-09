// M1b 多文档内存 spike（spec §4.2）：
// 测一个共享的 EmbedPDF 3.6.0 wasm 引擎同时保持多份 PDF 打开时的峰值 RSS。
// 两种场景分别在独立子进程里运行，避免前一组 wasm 线性内存残留污染后一组读数。
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, SAMPLES } from '../m0/config.ts';

const VIEWPORT = { kind: 'scale', scale: 1.5 } as const;
const OUT_DIR = process.env.KAIJUAN_M1B_OUT ?? 'F:/tmp/kaijuan-m1b-out';

const COMMON_FILES = [
  'wps/contract.pdf',
  'wps/report-table.pdf',
  'wps/slides.pdf',
  'wps/pictures.pdf',
  'public/arxiv-attention.pdf',
  'public/pdfjs-tracemonkey.pdf',
  'public/gov-catalog-2004.pdf',
  'public/nasa-earth-as-art.pdf',
  'generated/big-520p.pdf',
];

const EXTREME_FILES = [
  'generated/big-520p.pdf',
  'generated/big-520p.pdf',
  'generated/big-520p.pdf',
];

function rssBytes(): number {
  return process.memoryUsage().rss;
}

function toMB(bytes: number): number {
  return Math.round(bytes / 2 ** 20);
}

async function runScenario(name: 'common' | 'extreme' | 'stress') {
  const rels =
    name === 'common'
      ? COMMON_FILES
      : name === 'extreme'
        ? EXTREME_FILES
        : Array.from({ length: 6 }, () => 'generated/big-520p.pdf');
  let peakRss = rssBytes();
  const samplePeak = (): number => {
    const cur = rssBytes();
    if (cur > peakRss) peakRss = cur;
    return toMB(cur);
  };
  const sampler = setInterval(samplePeak, 20);

  const steps: {
    index: number;
    file: string;
    bytes: number;
    pageCount: number;
    openAndRenderMs: number;
    rssAfterMB: number;
    peakSoFarMB: number;
    error?: string;
  }[] = [];

  const engine = await createEngine();
  // 预热引擎，口径与 M0 bigfile 一致
  const warmup = await engine.open(
    { kind: 'bytes', bytes: new Uint8Array(await readFile(join(SAMPLES, 'generated/form.pdf'))) },
    { scope: ['*'] },
  );
  await warmup.close();
  const baselineRssMB = samplePeak();

  const docs: any[] = [];
  let failed = false;

  for (let i = 0; i < rels.length; i++) {
    const rel = rels[i]!;
    const abs = join(SAMPLES, rel);
    const bytes = new Uint8Array(await readFile(abs));
    const t0 = performance.now();
    try {
      const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
      const { pages } = await doc.pages.list();
      await doc.page(pages[0]!.ref).render.raw({ viewport: VIEWPORT });
      if (pages.length > 260) {
        await doc.page(pages[260]!.ref).render.raw({ viewport: VIEWPORT });
      }
      docs.push({ rel, doc, pages });
      const rssAfterMB = samplePeak();
      steps.push({
        index: i + 1,
        file: rel,
        bytes: bytes.length,
        pageCount: pages.length,
        openAndRenderMs: Math.round(performance.now() - t0),
        rssAfterMB,
        peakSoFarMB: toMB(peakRss),
      });
    } catch (err) {
      failed = true;
      const rssAfterMB = samplePeak();
      steps.push({
        index: i + 1,
        file: rel,
        bytes: bytes.length,
        pageCount: 0,
        openAndRenderMs: Math.round(performance.now() - t0),
        rssAfterMB,
        peakSoFarMB: toMB(peakRss),
        error: err instanceof Error ? err.message : String(err),
      });
      break;
    }
  }

  // 全部保持打开的状态下，模拟切回第一份和最后一份文档再次渲染
  const revisit: { file: string; page: number; ms: number; rssAfterMB: number }[] = [];
  if (!failed && docs.length > 0) {
    for (const item of [docs[0], docs[docs.length - 1]]) {
      const targetIdx = item.pages.length > 100 ? 100 : item.pages.length - 1;
      const t0 = performance.now();
      await item.doc.page(item.pages[targetIdx]!.ref).render.raw({ viewport: VIEWPORT });
      revisit.push({
        file: item.rel,
        page: targetIdx + 1,
        ms: Math.round(performance.now() - t0),
        rssAfterMB: samplePeak(),
      });
    }
  }

  // 测关闭文档后 RSS 是否回落（评估后台标签卸载能省多少内存）
  for (const item of docs) {
    await item.doc.close();
  }
  const rssAfterCloseDocsMB = samplePeak();

  await engine.destroy();
  const rssAfterDestroyEngineMB = samplePeak();
  clearInterval(sampler);

  return {
    scenario: name,
    baselineRssMB,
    peakRssMB: toMB(peakRss),
    under2GB: toMB(peakRss) < 2048,
    failed,
    steps,
    revisit,
    rssAfterCloseDocsMB,
    rssAfterDestroyEngineMB,
  };
}

const scenarioIdx = process.argv.indexOf('--scenario');
if (scenarioIdx !== -1) {
  const mode = process.argv[scenarioIdx + 1] as 'common' | 'extreme' | 'stress';
  const result = await runScenario(mode);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} else {
  const runChild = (mode: 'common' | 'extreme' | 'stress') => {
    const out = execFileSync(process.execPath, [import.meta.filename, '--scenario', mode], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    const line = out.trim().split('\n').at(-1)!;
    return JSON.parse(line);
  };

  const common = runChild('common');
  const extreme = runChild('extreme');
  const stress = runChild('stress');
  const summary = {
    measuredAt: new Date().toISOString(),
    nodeVersion: process.version,
    common,
    extreme,
    stress,
  };
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, 'multidoc_memory.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}
