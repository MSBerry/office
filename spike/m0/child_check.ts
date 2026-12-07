// 第 6 项：在 fork 出来的 Node 子进程里跑 EmbedPDF wasm，合并后的页数要对得上。
// 原生运行时（win32-x64）启动失败已知，见设计 §3，这里只验 wasm。
import { fork } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outDir, pdfcheck, SAMPLES } from './config.ts';

const a = join(SAMPLES, 'wps', 'contract.pdf');
const b = join(SAMPLES, 'public', 'arxiv-attention.pdf');
const dir = await outDir('child');
const out = join(dir, 'merged.pdf');

const child = fork(join(import.meta.dirname, 'child_worker.ts'));
const reply: any = await new Promise((resolve, reject) => {
  child.once('message', resolve);
  child.once('exit', (code) => { if (code !== 0) reject(new Error(`子进程退出码 ${code}`)); });
  child.send({ a, b, out });
});
const bPages = pdfcheck('enc', b, '').pageCount;
const merged = pdfcheck('enc', out, '');
// MuPDF 会静默修好坏 xref：页数对得上不够，还要确认它没被「修」过。
const result = { ...reply, bPages, mergedPagesByMuPDF: merged.pageCount, mergedRepaired: merged.repaired,
  pass: reply.after === reply.before + bPages && merged.pageCount === reply.after && reply.pngBytes > 0 && !merged.repaired };
await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
