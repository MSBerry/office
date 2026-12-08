// 任务进程。跑在 Electron 的 utilityProcess 里：有 Node API，没有 DOM，崩了只死自己。
// M1a 只有 smoke 一种任务，用来证明 PDFium wasm 在这个进程里真的能跑。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';

/**
 * 回退字体的位置。打包后由 electron-builder 的 extraResources 放到 resources/fonts/ 下；
 * 开发时直接从 node_modules 读。M1b 真正渲染中文要靠它（M0 第 9 项：不配的话中文整段消失）。
 */
function notoSansScPath(): string {
  return process.env.KAIJUAN_FONT_DIR !== undefined
    ? join(process.env.KAIJUAN_FONT_DIR, 'NotoSansHans-Regular.otf')
    : join(__dirname, '../../node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');
}

async function smoke(): Promise<JobResult> {
  const t0 = performance.now();
  const font = await readFile(notoSansScPath());
  // ⚠️ 别去掉 prefer: 'wasm'：3.6.0 的 win32-x64 原生运行时启动就报
  // the last-resort font did not register（M0 报告「环境问题」第 1 条）。
  const engine = localEngine({
    runtime: { prefer: 'wasm' },
    fallbackFonts: [{ key: 'noto-sc', familyName: 'Noto Sans SC', data: new Uint8Array(font) }],
  });
  const bytes = new Uint8Array(await readFile(join(SAMPLES, 'wps', 'contract.pdf')));
  const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
  const { pages, pageCount } = await doc.pages.list();
  const first = pages[0];
  if (first === undefined) throw new Error('样本一页都没有，KAIJUAN_SAMPLES 指对了吗');
  const img = await doc.page(first.ref).render.image({ viewport: { kind: 'scale', scale: 1 }, format: 'png' });
  if (img.source.kind !== 'bytes') throw new Error(`预期渲染结果是 bytes，实际是 ${img.source.kind}`);
  await doc.close();
  await engine.destroy();
  return {
    ok: true,
    pageCount,
    pngBytes: img.source.bytes.length,
    fontBytes: font.length,
    ms: Math.round(performance.now() - t0),
  };
}

process.parentPort.on('message', (event) => {
  const request = event.data as JobRequest;
  void (async () => {
    try {
      if (request.kind !== 'smoke') throw new Error(`未知任务类型 ${String(request.kind)}`);
      process.parentPort.postMessage(await smoke());
    } catch (err) {
      process.parentPort.postMessage({
        ok: false,
        error: err instanceof Error ? (err.stack ?? err.message) : String(err),
      } satisfies JobResult);
    }
  })();
});
