// 第 9 项：两种不嵌字体的中文样本，分别在「不配 / 配」中文回退字体时渲染，数墨迹、取文字，并存图供人看。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, openPdf, outDir, SAMPLES } from './config.ts';

const FILES = ['generated/nonembedded-stsong-ucs2.pdf', 'generated/nonembedded-fangsong-gbk.pdf'];
const VIEWPORT = { kind: 'scale', scale: 2 } as const;

/** 深色像素占比：中文整段消失时接近 0。 */
function inkRatio(raw: { width: number; height: number; stride: number; data: ArrayBuffer }): number {
  const px = new Uint8Array(raw.data);
  let dark = 0;
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      const i = y * raw.stride + x * 4;
      if (px[i + 3] > 0 && (px[i] + px[i + 1] + px[i + 2]) / 3 < 128) dark++;
    }
  }
  return dark / (raw.width * raw.height);
}

const dir = await outDir('nonembedded');
const results = [];
for (const cjkFallback of [false, true]) {
  const engine = await createEngine({ cjkFallback });
  for (const rel of FILES) {
    const doc = await openPdf(engine, join(SAMPLES, rel));
    const page = doc.page((await doc.pages.list()).pages[0].ref);
    const ink = inkRatio(await page.render.raw({ viewport: VIEWPORT }));
    const png = await page.render.image({ viewport: VIEWPORT, format: 'png' });
    const name = `${(rel.split('/').pop() ?? rel).replace('.pdf', '')}-${cjkFallback ? 'fallback' : 'none'}`;
    await writeFile(join(dir, `${name}.png`), png.source.bytes);
    const text = (await page.text.get()).text;
    await doc.close();
    results.push({ sample: rel, cjkFallback, inkRatio: +ink.toFixed(5), textStartsWith: text.slice(0, 20) });
  }
  await engine.destroy();
}
await writeFile(join(dir, 'result.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results));
