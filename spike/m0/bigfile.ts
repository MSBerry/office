// 第 2 项：520 页、≥200 MB 的文件，打开 + 首页渲染耗时、跳页渲染耗时、进程内存峰值。
// 用 render.raw() 计时：应用里拿原始像素画到 canvas，不经过 PNG 编码。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, openPdf, outDir, SAMPLES } from './config.ts';

const FILE = join(SAMPLES, 'generated', 'big-520p.pdf');
const JUMPS = [100, 260, 400, 519];
const VIEWPORT = { kind: 'scale', scale: 1.5 } as const;

let peakRss = 0;
const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 20);

const engine = await createEngine();
// 先开一份小文件把 wasm 启动掉：应用里引擎在启动时就预热，首屏不该算启动时间。
await (await openPdf(engine, join(SAMPLES, 'generated', 'form.pdf'))).close();

const bytes = await readFile(FILE);
const t0 = performance.now();
const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
const { pages } = await doc.pages.list();
await doc.page(pages[0].ref).render.raw({ viewport: VIEWPORT });
const firstMs = Math.round(performance.now() - t0);

const jumps = [];
for (const idx of JUMPS) {
  const t = performance.now();
  await doc.page(pages[idx].ref).render.raw({ viewport: VIEWPORT });
  jumps.push({ page: idx + 1, ms: Math.round(performance.now() - t) });
}
await doc.close();
await engine.destroy();
clearInterval(sampler);

const peakRssMB = Math.round(peakRss / 2 ** 20);
const result = {
  file: FILE, bytes: bytes.length, pageCount: pages.length, openAndFirstRenderMs: firstMs, jumps, peakRssMB,
  pass: { first: firstMs <= 3000, jumps: jumps.every((j) => j.ms <= 1000), memory: peakRssMB < 2048 },
};
await writeFile(join(await outDir('bigfile'), 'embedpdf.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
