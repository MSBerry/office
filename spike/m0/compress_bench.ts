// 第 8 项：10 份含图样本 × 16 组（DPI × 质量）参数，记体积和各类跳过次数，并渲染第 1 页供人看画质。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compressImages } from './compress.ts';
import { createEngine, outDir, SAMPLES } from './config.ts';

const SAMPLE_FILES = [
  ...[1, 2, 3, 4, 5, 6].map((i) => `generated/image-heavy-0${i}.pdf`),
  'wps/pictures.pdf', 'public/nasa-earth-as-art.pdf', 'public/shanghai-huabao-1925-06-06.pdf', 'public/pdfjs-cmykjpeg.pdf',
];
const DPIS = [300, 200, 150, 100];
const QUALITIES = [85, 75, 60, 45];

const engine = await createEngine();
const dir = await outDir('compress');
const rows = [];
for (const rel of SAMPLE_FILES) {
  const src = new Uint8Array(await readFile(join(SAMPLES, rel)));
  const sampleDir = await outDir('compress', rel.replace(/[\\/]/g, '__'));
  for (const maxDpi of DPIS) {
    for (const quality of QUALITIES) {
      const t0 = performance.now();
      const { out, stats } = await compressImages(src, { maxDpi, quality });
      const ms = Math.round(performance.now() - t0);
      const doc = await engine.open({ kind: 'bytes', bytes: out }, { scope: ['*'] });
      const { pages } = await doc.pages.list();
      const png = await doc.page(pages[0].ref).render.image({ viewport: { kind: 'scale', scale: 1.5 }, format: 'png' });
      await writeFile(join(sampleDir, `${maxDpi}dpi-q${quality}.png`), png.source.bytes);
      await doc.close();
      rows.push({ sample: rel, maxDpi, quality, beforeBytes: src.length, afterBytes: out.length, ratio: +(out.length / src.length).toFixed(3), ms, ...stats });
    }
  }
  console.log(`${rel}: 完成`);
}
await engine.destroy();
const header = Object.keys(rows[0]);
const csv = [header.join(','), ...rows.map((r: any) => header.map((k) => JSON.stringify(r[k] ?? '')).join(','))].join('\n');
await writeFile(join(dir, 'result.csv'), csv);
await writeFile(join(dir, 'result.json'), JSON.stringify(rows, null, 2));
console.log(`共 ${rows.length} 行，见 ${join(dir, 'result.csv')}`);
