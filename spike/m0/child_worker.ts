// 第 6 项子进程：合并两份 PDF、渲染最后一页、重写保存。M1 的 utilityProcess 也是一个 Node 进程，做的就是这些事。
import { readFile, writeFile } from 'node:fs/promises';
import { createEngine, openPdf } from './config.ts';

process.once('message', async ({ a, b, out }: { a: string; b: string; out: string }) => {
  const t0 = performance.now();
  const engine = await createEngine();
  const doc = await openPdf(engine, a);
  const before = (await doc.pages.list()).pageCount;
  await doc.apply({ ops: [{ type: 'pages.insert', source: new Uint8Array(await readFile(b)) }] });
  const { pageCount: after, pages } = await doc.pages.list();
  const img = await doc.page(pages[after - 1].ref).render.image({ viewport: { kind: 'scale', scale: 1 }, format: 'png' });
  const merged = await doc.download({ mode: 'rewrite' });
  await writeFile(out, merged);
  await doc.close();
  await engine.destroy();
  process.send?.({ before, after, pngBytes: img.source.bytes.length, outBytes: merged.length, ms: Math.round(performance.now() - t0) });
  process.disconnect();
});
