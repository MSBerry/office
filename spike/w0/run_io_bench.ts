/**
 * W0 #3 / #4 / #5 / #6 综合基准脚本：
 * 运行扫描器全集校验、4 份真实 .docx（含 100 页 5 万字大表与真 WPS 文档）往返压测、
 * GB18030/UTF-8 BOM 文本与 GFM Markdown 校验，并输出结果供 Python/WPS 独立核验。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  astToDocxBytes,
  CHINESE_FONT_SIZE_PT,
  decodeTextSmart,
  docxBytesToAst,
  encodeTextWithEncoding,
} from './docx_roundtrip.ts';
import { scanDocxBytes } from './scan_docx.ts';

const ROOT = join(process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples', 'word');
const OUT_DIR = join(ROOT, '_w0_out');
mkdirSync(OUT_DIR, { recursive: true });

// 1. W0 #5 扫描器精确性全量验证（13 个 .docx/.docm 文件）
const scanExpectations: Array<{ rel: string; kind: 'ok' | 'encrypted' | 'corrupt'; mustHave?: string[] }> = [
  { rel: 'generated/styles-matrix.docx', kind: 'ok', mustHave: [] },
  { rel: 'generated/long-100p.docx', kind: 'ok', mustHave: [] },
  { rel: 'wps/wps-official-doc.docx', kind: 'ok', mustHave: [] },
  { rel: 'wps/wps-contract.docx', kind: 'ok', mustHave: [] },
  { rel: 'wps/wps-encrypted.docx', kind: 'encrypted' },
  { rel: 'edge/encrypted.docx', kind: 'encrypted' },
  { rel: 'edge/corrupt.docx', kind: 'corrupt' },
  { rel: 'edge/with-track-changes.docx', kind: 'ok', mustHave: ['审阅修订'] },
  { rel: 'edge/with-comments.docx', kind: 'ok', mustHave: ['批注'] },
  { rel: 'edge/with-omml-math.docx', kind: 'ok', mustHave: ['数学公式'] },
  { rel: 'edge/with-smartart.docx', kind: 'ok', mustHave: ['SmartArt 图形'] },
  { rel: 'edge/with-textbox.docx', kind: 'ok', mustHave: ['文本框'] },
  { rel: 'edge/with-macro.docm', kind: 'ok', mustHave: ['VBA 宏'] },
];

const scanResults = scanExpectations.map((item) => {
  const got = scanDocxBytes(new Uint8Array(readFileSync(join(ROOT, item.rel))));
  let pass = got.kind === item.kind;
  if (pass && item.mustHave !== undefined) {
    if (item.mustHave.length === 0) pass = got.features.length === 0;
    else pass = item.mustHave.every((f) => got.features.includes(f));
  }
  return { rel: item.rel, pass, got };
});

// 2. W0 #3 & #4 往返读写与 100 页大文档性能实测
const roundtripTargets = [
  ['styles-matrix.docx', 'generated/styles-matrix.docx'],
  ['long-100p.docx', 'generated/long-100p.docx'],
  ['wps-official-doc.docx', 'wps/wps-official-doc.docx'],
  ['wps-contract.docx', 'wps/wps-contract.docx'],
] as const;

const roundtripBench: Array<Record<string, unknown>> = [];
for (const [outName, rel] of roundtripTargets) {
  const raw = new Uint8Array(readFileSync(join(ROOT, rel)));
  const t0 = performance.now();
  const ast = docxBytesToAst(raw);
  const t1 = performance.now();
  const out = await astToDocxBytes(ast);
  const t2 = performance.now();
  writeFileSync(join(OUT_DIR, outName), out);

  let charCount = 0;
  let tableCount = 0;
  let imageCount = 0;
  for (const b of ast.blocks) {
    if (b.kind === 'table') {
      tableCount++;
      for (const r of b.rows) for (const c of r) for (const p of c.paragraphs) for (const i of p.inlines) if (i.kind === 'text') charCount += i.text.length;
    } else {
      for (const i of b.inlines) {
        if (i.kind === 'text') charCount += i.text.length;
        else imageCount++;
      }
    }
  }
  roundtripBench.push({
    file: outName,
    inBytes: raw.byteLength,
    outBytes: out.byteLength,
    parseMs: Math.round(t1 - t0),
    serializeMs: Math.round(t2 - t1),
    blocks: ast.blocks.length,
    tables: tableCount,
    images: imageCount,
    chars: charCount,
  });
}

// 3. W0 #6 中文字号表 & GB18030/UTF-8 BOM TXT & GFM MD 验证
const gbkRaw = new Uint8Array(readFileSync(join(ROOT, 'text/gbk-notice.txt')));
const gbkDec = decodeTextSmart(gbkRaw);
const gbkRe = decodeTextSmart(encodeTextWithEncoding(gbkDec.text, gbkDec.encoding));

const bomRaw = new Uint8Array(readFileSync(join(ROOT, 'text/utf8-bom-notice.txt')));
const bomDec = decodeTextSmart(bomRaw);
const mdRaw = new Uint8Array(readFileSync(join(ROOT, 'text/gfm-spec.md')));
const mdDec = decodeTextSmart(mdRaw);

const encodingCheck = {
  chineseFontSizeSlots: CHINESE_FONT_SIZE_PT.length,
  gbkDetected: gbkDec.encoding === 'gb18030',
  gbkRareCharsIntact: gbkRe.text.includes('镕、喆、堃') && !gbkRe.text.includes('\ufffd'),
  bomDetected: bomDec.encoding === 'utf-8-bom',
  mdDetected: mdDec.encoding === 'utf-8' && mdDec.text.includes('| 模块 | 扩展名 | 许可证 |'),
};

// 4. 独立 Python (zipfile + XML + python-docx + 真 WPS 文字 KWPS.Application) 校验
const pyOut = execFileSync(
  'python',
  [join(process.cwd(), 'spike/w0/verify_word_interop.py'), '--out-dir', OUT_DIR, '--wps'],
  { encoding: 'utf8', timeout: 90_000 },
);
const interopReport = JSON.parse(pyOut);

const summary = {
  w0_5_scan: {
    passed: scanResults.filter((r) => r.pass).length,
    total: scanResults.length,
    failures: scanResults.filter((r) => !r.pass),
  },
  w0_3_4_roundtrip: roundtripBench,
  w0_6_encoding: encodingCheck,
  w0_3_interop: interopReport,
};
writeFileSync(join(OUT_DIR, 'w0_io_summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
