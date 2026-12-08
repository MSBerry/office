// 第 3 项：往页面上压平写中文（文本框批注 → flatten）之后文件涨多少，判断字体是不是子集嵌入。
// 基线是「同一文件不改，直接 rewrite 保存」的大小：rewrite 本身就会改变文件大小，不能拿原文件直接比。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, openPdf, outDir, pdfcheck, REPO, SAMPLES } from './config.ts';

const SRC = join(SAMPLES, 'wps', 'contract.pdf');
const corpus = await readFile(join(REPO, 'tools/samples/scan_corpus.txt'), 'utf8');
const han200 = Array.from(new Set([...corpus].filter((ch) => /\p{Script=Han}/u.test(ch)))).slice(0, 200).join('');

const CASES = [
  { name: 'watermark-8-chars', pages: 'first', text: '机密文件 仅限内部', fontSize: 36 },
  { name: 'page-numbers-all-pages', pages: 'all', text: null, fontSize: 10 },
  { name: 'paragraph-200-distinct-chars', pages: 'first', text: han200, fontSize: 10 },
] as const;
const LIMIT = 1024 * 1024;

const engine = await createEngine();
const dir = await outDir('font');

const baselineDoc = await openPdf(engine, SRC);
const baseline = (await baselineDoc.download({ mode: 'rewrite' })).length;
await baselineDoc.close();

const results = [];
for (const c of CASES) {
  const doc = await openPdf(engine, SRC);
  const { pages, pageCount } = await doc.pages.list();
  const targets = c.pages === 'all' ? pages : [pages[0]];
  for (const [i, p] of targets.entries()) {
    const page = doc.page(p.ref);
    const contents = c.text ?? `第 ${i + 1} 页 共 ${pageCount} 页`;
    const box = c.text === han200
      ? { x: 60, y: 300, width: 470, height: 300 }
      : c.fontSize >= 24
        ? { x: 100, y: 740, width: 380, height: 60 }
        : { x: 220, y: 780, width: 200, height: 24 };
    const created = await page.annotations.create({ subtype: 'free-text', box, contents, fontFamily: 'noto-sc', fontSize: c.fontSize });
    await page.annotations.flatten([created.annotation.ref]);
  }
  const out = await doc.download({ mode: 'rewrite' });
  const file = join(dir, `${c.name}.pdf`);
  await writeFile(file, out);
  const png = await doc.page(pages[0].ref).render.image({ viewport: { kind: 'scale', scale: 1.5 }, format: 'png' });
  await writeFile(join(dir, `${c.name}-p1.png`), png.source.bytes);
  await doc.close();
  const delta = out.length - baseline;
  results.push({ case: c.name, baselineBytes: baseline, afterBytes: out.length, deltaBytes: delta, pass: delta < LIMIT, fonts: pdfcheck('fonts', file).fonts });
}
await engine.destroy();
await writeFile(join(dir, 'result.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map(({ fonts, ...r }) => r)));
