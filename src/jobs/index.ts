// 任务进程。跑在 Electron 的 utilityProcess 里：有 Node API，没有 DOM，崩了只死自己。
// M2 承载 PDF 合并与拆分（设计 §7.2、§8）：全程可取消，取消或失败时清理半成品。
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import { atomicWriteFile } from '../main/atomic-write.ts';
import { defaultDerivedPath, uniqueOutputPath } from '../main/output-path.ts';
import type {
  JobChildMessage,
  JobParentMessage,
  JobRequest,
  JobResult,
  MergeRequest,
  SplitRequest,
} from '../shared/jobs.ts';
import { parsePageRange } from '../shared/page-range.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';

class CancelledError extends Error {
  constructor() {
    super('任务已取消');
    this.name = 'CancelledError';
  }
}

/**
 * 回退字体的位置。打包后由 electron-builder 的 extraResources 放到 resources/fonts/ 下；
 * 开发时直接从 node_modules 读。
 */
function notoSansScPath(): string {
  return process.env.KAIJUAN_FONT_DIR !== undefined
    ? join(process.env.KAIJUAN_FONT_DIR, 'NotoSansHans-Regular.otf')
    : join(__dirname, '../../node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');
}

async function createJobEngine() {
  let fallbackFonts: { key: string; familyName: string; data: Uint8Array }[] = [];
  const fontPath = notoSansScPath();
  if (existsSync(fontPath)) {
    const font = await readFile(fontPath);
    fallbackFonts = [{ key: 'noto-sc', familyName: 'Noto Sans SC', data: new Uint8Array(font) }];
  }
  // ⚠️ 别去掉 prefer: 'wasm'：3.6.0 的 win32-x64 原生运行时启动就报
  // the last-resort font did not register（M0 报告「环境问题」第 1 条）。
  return localEngine({
    runtime: { prefer: 'wasm' },
    signedDocumentPolicy: 'permit',
    fallbackFonts,
  });
}

function post(message: JobChildMessage): void {
  process.parentPort.postMessage(message);
}

function cleanupFiles(paths: Iterable<string>): void {
  for (const p of paths) {
    if (existsSync(p)) {
      try {
        rmSync(p, { force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

async function smoke(): Promise<JobResult> {
  const t0 = performance.now();
  const font = await readFile(notoSansScPath());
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
    kind: 'smoke',
    pageCount,
    pngBytes: img.source.bytes.length,
    fontBytes: font.length,
    ms: Math.round(performance.now() - t0),
  };
}

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase();
  } catch {
    return resolve(a).toLowerCase() === resolve(b).toLowerCase();
  }
}

async function runMerge(req: MergeRequest, isCancelled: () => boolean): Promise<JobResult> {
  if (req.inputs.length === 0) {
    return { ok: false, error: '请至少选择一个 PDF 文件' };
  }

  // 设计 §6：输出绝不覆盖任何源文件；若冲突则自动改用派生路径
  let outputPath = req.outputPath;
  if (req.inputs.some((item) => samePath(item.path, outputPath))) {
    outputPath = defaultDerivedPath(outputPath, '合并');
  }

  const engine = await createJobEngine();
  const written: string[] = [];
  let targetDoc: Awaited<ReturnType<typeof engine.open>> | undefined;

  const ensureNotCancelled = (): void => {
    if (isCancelled()) throw new CancelledError();
  };

  try {
    const total = req.inputs.length;
    for (let i = 0; i < total; i++) {
      ensureNotCancelled();
      const item = req.inputs[i]!;
      post({
        type: 'progress',
        progress: {
          jobId: req.jobId,
          percent: Math.round((i / total) * 85),
          message: `正在处理第 ${i + 1} / ${total} 个文件：${basename(item.path)}`,
        },
      });

      const rawBytes: Uint8Array = new Uint8Array(await readFile(item.path));
      ensureNotCancelled();

      const rangeSpec = item.range?.trim() ?? '';
      let partBytes: Uint8Array = rawBytes;

      if (rangeSpec !== '') {
        const srcDoc = await engine.open({ kind: 'bytes', bytes: rawBytes }, { scope: ['*'] });
        try {
          const { pages, pageCount } = await srcDoc.pages.list();
          const parsed = parsePageRange(rangeSpec, pageCount);
          if (!parsed.ok) {
            throw new Error(`「${basename(item.path)}」页码范围无效：${parsed.error}`);
          }
          const refs = parsed.pages.map((p) => pages[p - 1]!.ref);
          partBytes = await srcDoc.pages.extract(refs);
        } finally {
          await srcDoc.close();
        }
      }

      ensureNotCancelled();

      if (targetDoc === undefined) {
        targetDoc = await engine.open({ kind: 'bytes', bytes: partBytes }, { scope: ['*'] });
      } else {
        await targetDoc.pages.insert(partBytes, 'end');
      }
    }

    ensureNotCancelled();
    if (targetDoc === undefined) throw new Error('没有可合并的页面');

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 90, message: '正在生成合并后的 PDF…' },
    });

    const { pageCount } = await targetDoc.pages.list();
    const outBytes = await targetDoc.download({ mode: 'rewrite' });
    ensureNotCancelled();

    post({ type: 'partial-file', path: outputPath });
    written.push(outputPath);
    const writeRes = atomicWriteFile(outputPath, outBytes, { force: true });
    if (!writeRes.ok) {
      throw new Error(writeRes.reason === 'locked' ? `目标文件被占用：${outputPath}` : `写入失败：${writeRes.reason}`);
    }
    ensureNotCancelled();

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 100, message: '合并完成' },
    });

    return {
      ok: true,
      kind: 'merge',
      outputPath,
      pageCount,
      bytes: outBytes.byteLength,
    };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError) {
      return { ok: false, cancelled: true, error: '合并已取消' };
    }
    throw err;
  } finally {
    if (targetDoc !== undefined) {
      try {
        await targetDoc.close();
      } catch {
        // ignore
      }
    }
    try {
      await engine.destroy();
    } catch {
      // ignore
    }
  }
}

async function runSplit(req: SplitRequest, isCancelled: () => boolean): Promise<JobResult> {
  if (req.parts.length === 0) {
    return { ok: false, error: '没有可拆分的页码分段' };
  }

  const engine = await createJobEngine();
  const written: string[] = [];
  let srcDoc: Awaited<ReturnType<typeof engine.open>> | undefined;

  const ensureNotCancelled = (): void => {
    if (isCancelled()) throw new CancelledError();
  };

  try {
    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 5, message: '正在读取源文档…' },
    });
    const rawBytes = new Uint8Array(await readFile(req.sourcePath));
    ensureNotCancelled();

    srcDoc = await engine.open({ kind: 'bytes', bytes: rawBytes }, { scope: ['*'] });
    const { pages, pageCount } = await srcDoc.pages.list();
    const ext = extname(req.sourcePath) || '.pdf';
    const base = basename(req.sourcePath, ext);
    const total = req.parts.length;

    for (let i = 0; i < total; i++) {
      ensureNotCancelled();
      const part = req.parts[i]!;
      if (part.pages.length === 0) continue;
      for (const p of part.pages) {
        if (p < 1 || p > pageCount) {
          throw new Error(`页码 ${p} 超出文档范围（共 ${pageCount} 页）`);
        }
      }

      const refs = part.pages.map((p) => pages[p - 1]!.ref);
      const partBytes = await srcDoc.pages.extract(refs);
      ensureNotCancelled();

      const outPath = uniqueOutputPath(req.outputDir, `${base}_拆分_${part.label}`, '.pdf');
      post({ type: 'partial-file', path: outPath });
      written.push(outPath);

      const writeRes = atomicWriteFile(outPath, partBytes, { force: true });
      if (!writeRes.ok) {
        throw new Error(writeRes.reason === 'locked' ? `目标文件被占用：${outPath}` : `写入失败：${writeRes.reason}`);
      }
      ensureNotCancelled();

      post({
        type: 'progress',
        progress: {
          jobId: req.jobId,
          percent: Math.round(((i + 1) / total) * 100),
          message: `已导出 ${i + 1} / ${total} 份`,
        },
      });
    }

    return { ok: true, kind: 'split', outputPaths: written };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError) {
      return { ok: false, cancelled: true, error: '拆分已取消' };
    }
    throw err;
  } finally {
    if (srcDoc !== undefined) {
      try {
        await srcDoc.close();
      } catch {
        // ignore
      }
    }
    try {
      await engine.destroy();
    } catch {
      // ignore
    }
  }
}

let cancelled = false;

process.parentPort.on('message', (event) => {
  const data = event.data as JobParentMessage | JobRequest;
  if ('type' in data && data.type === 'cancel') {
    cancelled = true;
    return;
  }

  const request: JobRequest = 'type' in data && data.type === 'start' ? data.request : (data as JobRequest);
  void (async () => {
    try {
      let result: JobResult;
      if (request.kind === 'smoke') {
        result = await smoke();
      } else if (request.kind === 'merge') {
        result = await runMerge(request, () => cancelled);
      } else if (request.kind === 'split') {
        result = await runSplit(request, () => cancelled);
      } else {
        throw new Error(`未知任务类型 ${String((request as { kind?: unknown }).kind)}`);
      }
      post({ type: 'result', result });
    } catch (err) {
      post({
        type: 'result',
        result: {
          ok: false,
          error: err instanceof Error ? (err.message || err.stack || '任务执行失败') : String(err),
        },
      });
    }
  })();
});
