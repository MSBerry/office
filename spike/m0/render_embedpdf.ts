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
// 复核补的 11 个样本：覆盖 CalRGB/CMYK+JPEG 色彩空间、自由文本注释、两页表单、tracemonkey 这类长正文 PDF、
// 老报纸扫描合集、政府目录、NASA 大图册、WPS 图片页，以及两份故意不嵌入字体的生成样本（缺字形回退，算第 9 项，不算这里）。
const EXTRA_SAMPLES = [
  'public/pdfjs-calrgb.pdf', 'public/pdfjs-cmykjpeg.pdf', 'public/pdfjs-annotation-freetext.pdf',
  'public/pdfjs-form_two_pages.pdf', 'public/pdfjs-tracemonkey.pdf', 'public/shanghai-huabao-1925-06-06.pdf',
  'public/gov-catalog-2023.pdf', 'public/nasa-earth-as-art.pdf', 'wps/pictures.pdf',
  'generated/nonembedded-stsong-ucs2.pdf', 'generated/nonembedded-fangsong-gbk.pdf',
];
const MAX_PAGES = 12;
// nasa-earth-as-art.pdf 有 172 页、gov-catalog-2023.pdf 24 页：补充样本只为抽查新色彩空间/注释类型，
// 不需要通篇渲染，4 页封顶（复核时已按这个页数渲染过，结论一致）。
const EXTRA_MAX_PAGES = 4;
const SCALE = 1.5;

const engine = await createEngine();
const root = await outDir('render');
const items = [];
for (const rel of [...RENDER_SAMPLES, ...EXTRA_SAMPLES]) {
  const doc = await openPdf(engine, join(SAMPLES, rel));
  const { pages } = await doc.pages.list();
  const dir = await outDir('render', rel.replace(/[\\/]/g, '__'));
  const cap = EXTRA_SAMPLES.includes(rel) ? EXTRA_MAX_PAGES : MAX_PAGES;
  const count = Math.min(pages.length, cap);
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
