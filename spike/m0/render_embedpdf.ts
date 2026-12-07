// 第 1 项：用 EmbedPDF 把对照样本逐页渲染成 PNG，交给 compare_render.py 跟 MuPDF 比。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, openPdf, outDir, SAMPLES } from './config.ts';

const RENDER_SAMPLES = [
  'wps/contract.pdf', 'wps/report-table.pdf', 'wps/sheet.pdf', 'wps/slides.pdf',
  'public/arxiv-attention.pdf', 'public/irs-f1040.pdf', 'public/gov-catalog-2004.pdf',
  'public/pdfjs-TAMReview.pdf', 'public/pdfjs-blendmode.pdf', 'public/pdfjs-annotation-highlight.pdf',
  'generated/annotated.pdf', 'generated/form.pdf', 'scans/scanned-doc.pdf', 'public/beida-rikan-1924-12-04.pdf',
];
const MAX_PAGES = 12;
const SCALE = 1.5;

const engine = await createEngine();
const root = await outDir('render');
const items = [];
for (const rel of RENDER_SAMPLES) {
  const doc = await openPdf(engine, join(SAMPLES, rel));
  const { pages } = await doc.pages.list();
  const dir = await outDir('render', rel.replace(/[\\/]/g, '__'));
  const count = Math.min(pages.length, MAX_PAGES);
  for (let i = 0; i < count; i++) {
    const img = await doc.page(pages[i].ref).render.image({ viewport: { kind: 'scale', scale: SCALE }, format: 'png' });
    await writeFile(join(dir, `p${String(i + 1).padStart(3, '0')}.embedpdf.png`), img.source.bytes);
  }
  items.push({ sample: rel, dir, pages: count });
  await doc.close();
  console.log(`${rel}: ${count} 页`);
}
await writeFile(join(root, 'manifest.json'), JSON.stringify({ scale: SCALE, items }, null, 2));
await engine.destroy();
