// 任务进程。跑在 Electron 的 utilityProcess 里：有 Node API，没有 DOM，崩了只死自己。
// M2 合并/拆分 + M4 PDF 转图片 / 图片转 PDF / 压缩 / qpdf 加密与去密码（设计 §7.2、§7.4、§7.5、§8）。
// 全程回报进度、随时可取消，取消或失败时清理全部半成品；绝不覆盖源文件。
import { existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import sharp from 'sharp';
import { atomicWriteFile } from '../main/atomic-write.ts';
import { imagesToPdfBytes } from '../main/images-to-pdf.ts';
import { OfflineOcrRunner, pageHasEmbeddedText } from '../main/ocr-engine.ts';
import { embedInvisibleOcrLayer, type PageOcrLayer } from '../main/ocr-text-layer.ts';
import { defaultDerivedPath, uniqueOutputPath } from '../main/output-path.ts';
import { COMPRESS_PRESETS, compressPdfBytes } from '../main/pdf-compress.ts';
import { decryptPdfWithQpdf, encryptPdfWithQpdf } from '../main/qpdf.ts';
import {
  csvBytesToUniver,
  scanXlsxBytes,
  univerToCsvBytes,
  univerToXlsxBytes,
  xlsxBytesToUniver,
} from '../sheets-io/index.ts';
import {
  astToDocxBytes,
  astToEditorHtml,
  astToMdBytes,
  astToTxtBytes,
  docxBytesToAst,
  editorHtmlToAst,
  mdBytesToAst,
  scanDocxBytes,
  txtBytesToAst,
} from '../word-io/index.ts';
import type {
  CompressItemResult,
  CompressRequest,
  DecryptRequest,
  EncryptRequest,
  ImagesToPdfRequest,
  JobChildMessage,
  JobParentMessage,
  JobRequest,
  JobResult,
  MergeRequest,
  OcrRequest,
  PdfToImagesRequest,
  SheetsOpenRequest,
  SheetsSerializeRequest,
  SplitRequest,
  WordOpenRequest,
  WordSerializeRequest,
} from '../shared/jobs.ts';
import { parsePageRange } from '../shared/page-range.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';

class CancelledError extends Error {
  constructor() {
    super('任务已取消');
    this.name = 'CancelledError';
  }
}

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

function samePath(a: string, b: string): boolean {
  try {
    return realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase();
  } catch {
    return resolve(a).toLowerCase() === resolve(b).toLowerCase();
  }
}

function safeNonOverwritingPath(sourcePaths: readonly string[], requested: string, operation: string): string {
  if (sourcePaths.some((s) => samePath(s, requested))) {
    return defaultDerivedPath(requested, operation);
  }
  return requested;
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

async function runMerge(req: MergeRequest, isCancelled: () => boolean): Promise<JobResult> {
  if (req.inputs.length === 0) {
    return { ok: false, error: '请至少选择一个 PDF 文件' };
  }

  const outputPath = safeNonOverwritingPath(
    req.inputs.map((i) => i.path),
    req.outputPath,
    '合并',
  );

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

async function runPdfToImages(req: PdfToImagesRequest, isCancelled: () => boolean): Promise<JobResult> {
  const engine = await createJobEngine();
  const written: string[] = [];
  let srcDoc: Awaited<ReturnType<typeof engine.open>> | undefined;

  const ensureNotCancelled = (): void => {
    if (isCancelled()) throw new CancelledError();
  };

  try {
    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 5, message: '正在读取 PDF 文档…' },
    });
    const rawBytes = new Uint8Array(await readFile(req.sourcePath));
    ensureNotCancelled();

    srcDoc = await engine.open({ kind: 'bytes', bytes: rawBytes }, { scope: ['*'] });
    const { pages, pageCount } = await srcDoc.pages.list();

    let targetPages: number[];
    const spec = req.pageRange?.trim() ?? '';
    if (spec === '') {
      targetPages = Array.from({ length: pageCount }, (_, i) => i + 1);
    } else {
      const parsed = parsePageRange(spec, pageCount);
      if (!parsed.ok) throw new Error(parsed.error);
      targetPages = parsed.pages;
    }

    const base = basename(req.sourcePath, extname(req.sourcePath) || '.pdf');
    const ext = req.format === 'jpeg' ? '.jpg' : '.png';
    const scale = req.dpi / 72;
    const total = targetPages.length;

    for (let i = 0; i < total; i++) {
      ensureNotCancelled();
      const pageNum = targetPages[i]!;
      const pageInfo = pages[pageNum - 1]!;
      const rendered = await srcDoc.page(pageInfo.ref).render.image({
        viewport: { kind: 'scale', scale },
        format: 'png',
      });
      ensureNotCancelled();
      if (rendered.source.kind !== 'bytes') {
        throw new Error(`渲染第 ${pageNum} 页未返回图像字节`);
      }

      const outBytes: Uint8Array =
        req.format === 'jpeg'
          ? new Uint8Array(await sharp(rendered.source.bytes).jpeg({ quality: 92, mozjpeg: true }).toBuffer())
          : rendered.source.bytes;

      const numLabel = String(pageNum).padStart(Math.max(3, String(pageCount).length), '0');
      const outPath = uniqueOutputPath(req.outputDir, `${base}_${numLabel}`, ext);
      post({ type: 'partial-file', path: outPath });
      written.push(outPath);

      const writeRes = atomicWriteFile(outPath, outBytes, { force: true });
      if (!writeRes.ok) {
        throw new Error(`写入图片失败：${outPath}`);
      }
      ensureNotCancelled();

      post({
        type: 'progress',
        progress: {
          jobId: req.jobId,
          percent: Math.round(((i + 1) / total) * 100),
          message: `已导出第 ${i + 1} / ${total} 张图片`,
        },
      });
    }

    return { ok: true, kind: 'pdf-to-images', outputPaths: written };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError) {
      return { ok: false, cancelled: true, error: '转换已取消' };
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

async function runImagesToPdf(req: ImagesToPdfRequest, isCancelled: () => boolean): Promise<JobResult> {
  const written: string[] = [];
  const outputPath = safeNonOverwritingPath(req.imagePaths, req.outputPath, '转PDF');

  try {
    const pdfBytes = await imagesToPdfBytes(
      req.imagePaths,
      { pageSize: req.pageSize, marginMm: req.marginMm },
      {
        isCancelled,
        onProgress: (index, total) => {
          post({
            type: 'progress',
            progress: {
              jobId: req.jobId,
              percent: Math.round(((index + 1) / total) * 90),
              message: `正在合成第 ${index + 1} / ${total} 张图片…`,
            },
          });
        },
      },
    );
    if (isCancelled()) throw new CancelledError();

    post({ type: 'partial-file', path: outputPath });
    written.push(outputPath);
    const writeRes = atomicWriteFile(outputPath, pdfBytes, { force: true });
    if (!writeRes.ok) {
      throw new Error(writeRes.reason === 'locked' ? `目标文件被占用：${outputPath}` : `写入失败：${writeRes.reason}`);
    }
    if (isCancelled()) throw new CancelledError();

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 100, message: '合成完成' },
    });

    return {
      ok: true,
      kind: 'images-to-pdf',
      outputPath,
      pageCount: req.imagePaths.length,
      bytes: pdfBytes.byteLength,
    };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError || (err instanceof Error && err.message === 'CANCELLED')) {
      return { ok: false, cancelled: true, error: '图片转 PDF 已取消' };
    }
    throw err;
  }
}

async function runCompress(req: CompressRequest, isCancelled: () => boolean): Promise<JobResult> {
  if (req.inputs.length === 0) return { ok: false, error: '请至少选择一个 PDF 文件' };
  const level = COMPRESS_PRESETS[req.preset] ?? COMPRESS_PRESETS.medium;
  const written: string[] = [];
  const items: CompressItemResult[] = [];
  const total = req.inputs.length;

  try {
    for (let i = 0; i < total; i++) {
      if (isCancelled()) throw new CancelledError();
      const inputPath = req.inputs[i]!;
      const name = basename(inputPath);
      post({
        type: 'progress',
        progress: {
          jobId: req.jobId,
          percent: Math.round((i / total) * 100),
          message: `正在压缩（${i + 1} / ${total}）：${name}`,
        },
      });

      const srcBytes = new Uint8Array(await readFile(inputPath));
      if (isCancelled()) throw new CancelledError();

      const res = await compressPdfBytes(srcBytes, level, {
        isCancelled,
        onProgress: (subPct) => {
          const overall = Math.round(((i + subPct / 100) / total) * 100);
          post({
            type: 'progress',
            progress: {
              jobId: req.jobId,
              percent: Math.min(99, overall),
              message: `正在压缩（${i + 1} / ${total}）：${name}`,
            },
          });
        },
      });
      if (isCancelled()) throw new CancelledError();

      if (!res.worthWriting) {
        items.push({
          inputPath,
          skipped: true,
          reason: '这个文件已经没什么可压的',
          beforeBytes: res.beforeBytes,
          afterBytes: res.afterBytes,
        });
        continue;
      }

      const outPath = defaultDerivedPath(inputPath, '压缩');
      post({ type: 'partial-file', path: outPath });
      written.push(outPath);
      const writeRes = atomicWriteFile(outPath, res.out, { force: true });
      if (!writeRes.ok) {
        throw new Error(`写入压缩结果失败：${outPath}`);
      }
      if (isCancelled()) throw new CancelledError();

      items.push({
        inputPath,
        outputPath: outPath,
        skipped: false,
        beforeBytes: res.beforeBytes,
        afterBytes: res.afterBytes,
      });
    }

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 100, message: '压缩完成' },
    });
    return { ok: true, kind: 'compress', items };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError || (err instanceof Error && err.message === 'CANCELLED')) {
      return { ok: false, cancelled: true, error: '压缩已取消' };
    }
    throw err;
  }
}

async function runEncrypt(req: EncryptRequest, signal: AbortSignal): Promise<JobResult> {
  const outputPath = safeNonOverwritingPath([req.sourcePath], req.outputPath, '加密');
  const written: string[] = [outputPath];
  post({ type: 'partial-file', path: outputPath });
  post({
    type: 'progress',
    progress: { jobId: req.jobId, percent: 25, message: '正在使用 qpdf 加密文档…' },
  });

  try {
    await encryptPdfWithQpdf(
      req.sourcePath,
      outputPath,
      {
        openPassword: req.openPassword,
        ownerPassword: req.ownerPassword,
        compatOldReaders: req.compatOldReaders,
        forbidPrint: req.forbidPrint,
        forbidCopy: req.forbidCopy,
        forbidModify: req.forbidModify,
      },
      signal,
    );
    if (signal.aborted) throw new CancelledError();
    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 100, message: '加密完成' },
    });
    return { ok: true, kind: 'encrypt', outputPath };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError || signal.aborted || (err instanceof Error && err.message === 'CANCELLED')) {
      return { ok: false, cancelled: true, error: '加密已取消' };
    }
    throw err;
  }
}

async function runDecrypt(req: DecryptRequest, signal: AbortSignal): Promise<JobResult> {
  const outputPath = safeNonOverwritingPath([req.sourcePath], req.outputPath, '去密码');
  const written: string[] = [outputPath];
  post({ type: 'partial-file', path: outputPath });
  post({
    type: 'progress',
    progress: { jobId: req.jobId, percent: 25, message: '正在验证密码并解除保护…' },
  });

  try {
    await decryptPdfWithQpdf(req.sourcePath, outputPath, req.password, signal);
    if (signal.aborted) throw new CancelledError();
    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 100, message: '已去除密码' },
    });
    return { ok: true, kind: 'decrypt', outputPath };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError || signal.aborted || (err instanceof Error && err.message === 'CANCELLED')) {
      return { ok: false, cancelled: true, error: '去密码已取消' };
    }
    throw err;
  }
}

async function runOcr(req: OcrRequest, isCancelled: () => boolean): Promise<JobResult> {
  const outputPath = safeNonOverwritingPath([req.sourcePath], req.outputPath, 'OCR');
  const written: string[] = [];
  const engine = await createJobEngine();
  const ocr = new OfflineOcrRunner();
  let srcDoc: Awaited<ReturnType<typeof engine.open>> | undefined;

  const ensureNotCancelled = (): void => {
    if (isCancelled()) throw new CancelledError();
  };

  try {
    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 2, message: '正在检查文档页面文字层…' },
    });
    const rawBytes = new Uint8Array(await readFile(req.sourcePath));
    ensureNotCancelled();

    srcDoc = await engine.open({ kind: 'bytes', bytes: rawBytes }, { scope: ['*'] });
    const { pages, pageCount } = await srcDoc.pages.list();

    let targetPages: number[];
    const spec = req.pageRange?.trim() ?? '';
    if (spec === '') {
      targetPages = Array.from({ length: pageCount }, (_, i) => i + 1);
    } else {
      const parsed = parsePageRange(spec, pageCount);
      if (!parsed.ok) throw new Error(parsed.error);
      targetPages = parsed.pages;
    }

    const pagesToOcr: number[] = [];
    let skippedPages = 0;

    for (const pageNum of targetPages) {
      ensureNotCancelled();
      if (req.skipPagesWithText) {
        const txt = await srcDoc.page(pages[pageNum - 1]!.ref).text.get();
        if (pageHasEmbeddedText(txt.text)) {
          skippedPages++;
          continue;
        }
      }
      pagesToOcr.push(pageNum);
    }

    if (pagesToOcr.length === 0) {
      return {
        ok: true,
        kind: 'ocr',
        recognizedPages: 0,
        skippedPages,
        totalChars: 0,
        beforeBytes: rawBytes.byteLength,
        afterBytes: rawBytes.byteLength,
        noWorkReason: '所选页面均已有可搜索文字，无需 OCR 识别。',
      };
    }

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 8, message: '正在加载内置离线 OCR 模型（PP-OCRv6 small）…' },
    });
    await ocr.init();
    ensureNotCancelled();

    const layers: PageOcrLayer[] = [];
    let totalChars = 0;
    const scale300 = 300 / 72;

    for (let i = 0; i < pagesToOcr.length; i++) {
      ensureNotCancelled();
      const pageNum = pagesToOcr[i]!;
      post({
        type: 'progress',
        progress: {
          jobId: req.jobId,
          percent: Math.round(10 + (i / pagesToOcr.length) * 80),
          message: `正在按 300 DPI 识别第 ${pageNum} 页（${i + 1} / ${pagesToOcr.length}）…`,
        },
      });

      const rendered = await srcDoc.page(pages[pageNum - 1]!.ref).render.image({
        viewport: { kind: 'scale', scale: scale300 },
        format: 'png',
      });
      ensureNotCancelled();
      if (rendered.source.kind !== 'bytes') {
        throw new Error(`渲染第 ${pageNum} 页未返回图像字节`);
      }
      const pngBytes = rendered.source.bytes;
      const meta = await sharp(pngBytes).metadata();
      const imgW = meta.width ?? 0;
      const imgH = meta.height ?? 0;
      if (imgW <= 0 || imgH <= 0) continue;

      const items = await ocr.recognizePng(pngBytes);
      ensureNotCancelled();

      for (const item of items) {
        totalChars += item.text.length;
      }
      layers.push({
        pageIndex: pageNum - 1,
        imageWidth: imgW,
        imageHeight: imgH,
        items,
      });
    }

    post({
      type: 'progress',
      progress: { jobId: req.jobId, percent: 94, message: '正在写入无字形隐形文字层…' },
    });
    const outBytes = await embedInvisibleOcrLayer(rawBytes, layers);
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
      progress: { jobId: req.jobId, percent: 100, message: 'OCR 识别完成' },
    });

    return {
      ok: true,
      kind: 'ocr',
      outputPath,
      recognizedPages: pagesToOcr.length,
      skippedPages,
      totalChars,
      beforeBytes: rawBytes.byteLength,
      afterBytes: outBytes.byteLength,
    };
  } catch (err) {
    cleanupFiles(written);
    if (err instanceof CancelledError) {
      return { ok: false, cancelled: true, error: 'OCR 已取消' };
    }
    throw err;
  } finally {
    await ocr.destroy().catch(() => {});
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

async function runSheetsOpen(req: SheetsOpenRequest): Promise<JobResult> {
  const real = realpathSync.native(req.sourcePath);
  const stat = statSync(real);
  const name = basename(real);
  const ext = extname(real).toLowerCase();
  const rawBytes = new Uint8Array(await readFile(real));

  if (ext === '.csv' || ext === '.tsv') {
    const delimiter = ext === '.tsv' ? '\t' : ',';
    const { workbook, encoding } = csvBytesToUniver(rawBytes, req.unitId, name, delimiter);
    return {
      ok: true,
      kind: 'sheets-open',
      path: real,
      name,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sourceFormat: ext === '.tsv' ? 'tsv' : 'csv',
      csvEncoding: encoding,
      unsupportedFeatures: [],
      workbook,
    };
  }

  if (ext === '.xlsx' || ext === '.xlsm') {
    const scan = scanXlsxBytes(rawBytes);
    if (scan.kind === 'encrypted') {
      return {
        ok: false,
        error: '暂不支持打开带密码加密的表格文件，请先在 Excel 或 WPS 中解除密码后再打开。',
      };
    }
    if (scan.kind === 'corrupt') {
      return {
        ok: false,
        error: '文件已损坏或不是有效的 Excel (.xlsx) 文档。',
      };
    }
    const workbook = await xlsxBytesToUniver(rawBytes, req.unitId, name);
    return {
      ok: true,
      kind: 'sheets-open',
      path: real,
      name,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sourceFormat: 'xlsx',
      unsupportedFeatures: scan.features,
      workbook,
    };
  }

  return {
    ok: false,
    error: `暂不支持打开该表格格式（${ext || '未知扩展名'}），请使用 .xlsx、.csv 或 .tsv。`,
  };
}

async function runSheetsSerialize(req: SheetsSerializeRequest): Promise<JobResult> {
  if (req.format === 'csv' || req.format === 'tsv') {
    const delimiter = req.format === 'tsv' ? '\t' : ',';
    const bytes = univerToCsvBytes(req.workbook, req.csvEncoding ?? 'utf-8-bom', delimiter, req.sheetId);
    return { ok: true, kind: 'sheets-serialize', bytes };
  }
  const bytes = await univerToXlsxBytes(req.workbook);
  return { ok: true, kind: 'sheets-serialize', bytes };
}

async function runWordOpen(req: WordOpenRequest): Promise<JobResult> {
  const real = realpathSync.native(req.sourcePath);
  const stat = statSync(real);
  const name = basename(real);
  const ext = extname(real).toLowerCase();
  const rawBytes = new Uint8Array(await readFile(real));

  if (ext === '.txt') {
    const { ast, encoding } = txtBytesToAst(rawBytes);
    return {
      ok: true,
      kind: 'word-open',
      path: real,
      name,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sourceFormat: 'txt',
      textEncoding: encoding,
      unsupportedFeatures: [],
      ast,
      html: astToEditorHtml(ast),
    };
  }

  if (ext === '.md' || ext === '.markdown') {
    const { ast, encoding } = mdBytesToAst(rawBytes);
    return {
      ok: true,
      kind: 'word-open',
      path: real,
      name,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sourceFormat: 'md',
      textEncoding: encoding,
      unsupportedFeatures: [],
      ast,
      html: astToEditorHtml(ast),
    };
  }

  if (ext === '.docx' || ext === '.docm') {
    const scan = scanDocxBytes(rawBytes);
    if (scan.kind === 'encrypted') {
      return {
        ok: false,
        error: '暂不支持打开带密码加密的文字文档，请先在 Word 或 WPS 中解除密码后再打开。',
      };
    }
    if (scan.kind === 'corrupt') {
      return {
        ok: false,
        error: '文件已损坏或不是有效的 Word (.docx) 文档。',
      };
    }
    const ast = docxBytesToAst(rawBytes);
    return {
      ok: true,
      kind: 'word-open',
      path: real,
      name,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      sourceFormat: 'docx',
      unsupportedFeatures: scan.features,
      ast,
      html: astToEditorHtml(ast),
    };
  }

  return {
    ok: false,
    error: `暂不支持打开该文字格式（${ext || '未知扩展名'}），请使用 .docx、.md 或 .txt。`,
  };
}

async function runWordSerialize(req: WordSerializeRequest): Promise<JobResult> {
  const ast = editorHtmlToAst(req.html, req.baseAst);
  if (req.format === 'txt') {
    return { ok: true, kind: 'word-serialize', bytes: astToTxtBytes(ast, req.textEncoding ?? 'utf-8'), ast };
  }
  if (req.format === 'md') {
    return { ok: true, kind: 'word-serialize', bytes: astToMdBytes(ast, req.textEncoding ?? 'utf-8'), ast };
  }
  const bytes = await astToDocxBytes(ast);
  return { ok: true, kind: 'word-serialize', bytes, ast };
}

const abortController = new AbortController();

process.parentPort.on('message', (event) => {
  const data = event.data as JobParentMessage | JobRequest;
  if ('type' in data && data.type === 'cancel') {
    abortController.abort();
    return;
  }

  const request: JobRequest = 'type' in data && data.type === 'start' ? data.request : (data as JobRequest);
  const isCancelled = (): boolean => abortController.signal.aborted;

  void (async () => {
    try {
      let result: JobResult;
      if (request.kind === 'smoke') {
        result = await smoke();
      } else if (request.kind === 'merge') {
        result = await runMerge(request, isCancelled);
      } else if (request.kind === 'split') {
        result = await runSplit(request, isCancelled);
      } else if (request.kind === 'pdf-to-images') {
        result = await runPdfToImages(request, isCancelled);
      } else if (request.kind === 'images-to-pdf') {
        result = await runImagesToPdf(request, isCancelled);
      } else if (request.kind === 'compress') {
        result = await runCompress(request, isCancelled);
      } else if (request.kind === 'encrypt') {
        result = await runEncrypt(request, abortController.signal);
      } else if (request.kind === 'decrypt') {
        result = await runDecrypt(request, abortController.signal);
      } else if (request.kind === 'ocr') {
        result = await runOcr(request, isCancelled);
      } else if (request.kind === 'sheets-open') {
        result = await runSheetsOpen(request);
      } else if (request.kind === 'sheets-serialize') {
        result = await runSheetsSerialize(request);
      } else if (request.kind === 'word-open') {
        result = await runWordOpen(request);
      } else if (request.kind === 'word-serialize') {
        result = await runWordSerialize(request);
      } else {
        throw new Error(`未知任务类型 ${String((request as { kind?: unknown }).kind)}`);
      }
      post({ type: 'result', result });
    } catch (err) {
      post({
        type: 'result',
        result: {
          ok: false,
          error: err instanceof Error ? (err.message || '任务执行失败') : String(err),
        },
      });
    }
  })();
});
