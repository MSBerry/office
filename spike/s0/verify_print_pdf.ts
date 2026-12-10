/**
 * S0 #8 独立复核：用本项目现有 PDFium (@embedpdf/engine wasm) 打开 Electron printToPDF 产出的 PDF，
 * 验证页数、中文可选中文字提取与渲染非空白。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';

const SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:\\tmp\\kaijuan-samples', 'sheets');
const pdfPath = join(SAMPLES, '_s0_out', 's0_print_test.pdf');
const bytes = new Uint8Array(readFileSync(pdfPath));

const engine = await localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
try {
  const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
  const { pages, pageCount } = await doc.pages.list();
  const txt = await doc.page(pages[0]!.ref).text.get();
  const rendered = await doc.page(pages[0]!.ref).render.image({
    viewport: { kind: 'scale', scale: 1.5 },
    format: 'png',
  });
  const pngBytes = rendered.source.kind === 'bytes' ? rendered.source.bytes.byteLength : 0;
  const mustHave = ['开卷办公', '基础平台研发部', '¥12,580.50', '18.65%', '合计金额'];
  const missing = mustHave.filter((kw) => !txt.text.includes(kw));
  console.log('=== S0 #8: PDFium 复核导出 PDF ===');
  console.log(`  pdfBytes=${bytes.byteLength} pageCount=${pageCount} pngBytes=${pngBytes}`);
  console.log(`  extractedChars=${txt.text.length} missingKeywords=[${missing.join(', ')}]`);
  if (pageCount < 1 || missing.length > 0 || pngBytes < 2000) {
    process.exitCode = 1;
  }
  await doc.close();
} finally {
  if ('close' in engine && typeof engine.close === 'function') {
    await engine.close();
  }
}
