// 设计 §7.1：打印必须用 PDFium 渲染出的页面图像交给隐藏窗口调系统打印框，
// 绝不把原 PDF 交给 Chromium 内置 PDF 打印机（那会换引擎导致所见非所得）。
import { BrowserWindow, dialog } from 'electron';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type {
  ExportSheetPdfRequest,
  ExportSheetPdfResult,
  ExportWordPdfRequest,
  ExportWordPdfResult,
  PrintImagesRequest,
  PrintPageImage,
  PrintResult,
  PrintSheetRequest,
  PrintWordRequest,
} from '../shared/ipc.ts';
import type { SheetPrintOptions, UniverWorkbookData } from '../shared/sheets.ts';
import type { KaijuanDocAst, WordPrintOptions } from '../shared/word.ts';
import { buildSheetPrintHtml } from '../sheets-io/print-html.ts';
import { buildWordPrintHtml } from '../word-io/print-html.ts';
import { atomicWriteFile } from './atomic-write.ts';
import type { Logger } from './logger.ts';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 把 PDFium 渲染好的逐页图像拼成无边距打印页 HTML（纯函数，便于单测）。 */
export function buildPrintHtml(pages: readonly PrintPageImage[], title: string): string {
  const blocks = pages
    .map((p, i) => {
      const w = Math.max(1, Math.round(p.widthPt * 100) / 100);
      const h = Math.max(1, Math.round(p.heightPt * 100) / 100);
      const pageBreak = i === pages.length - 1 ? 'auto' : 'always';
      return `<div class="sheet" style="width:${w}pt;height:${h}pt;page-break-after:${pageBreak};break-after:${pageBreak === 'always' ? 'page' : 'auto'};"><img src="${p.dataUrl}" alt="第 ${i + 1} 页" /></div>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .sheet { margin: 0 auto; overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .sheet img { width: 100%; height: 100%; object-fit: contain; display: block; }
</style>
</head>
<body>
${blocks}
</body>
</html>`;
}

export async function printRenderedImages(request: PrintImagesRequest, log: Logger): Promise<PrintResult> {
  if (request.pages.length === 0) return { ok: false, error: '没有可打印的页面' };

  const dir = mkdtempSync(join(tmpdir(), 'kaijuan-print-'));
  const htmlPath = join(dir, 'print.html');
  let win: BrowserWindow | undefined;
  try {
    writeFileSync(htmlPath, buildPrintHtml(request.pages, request.title), 'utf8');
    win = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    await win.loadFile(htmlPath);
    // 确保所有页面图片解码完成后再唤起系统打印框，避免空白页
    await win.webContents.executeJavaScript(
      `Promise.all(Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; })))`,
    );

    const outcome = await new Promise<PrintResult>((resolve) => {
      win!.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        if (success) {
          resolve({ ok: true });
        } else if (failureReason === 'cancelled' || failureReason === 'canceled') {
          resolve({ ok: false, cancelled: true });
        } else {
          resolve({ ok: false, error: failureReason || '打印未完成' });
        }
      });
    });

    if (outcome.ok) log.info(`打印完成 ${request.title}（${request.pages.length} 页）`);
    else if (!outcome.cancelled) log.error(`打印失败 ${request.title}`, outcome.error);
    return outcome;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`打印异常 ${request.title}`, err);
    return { ok: false, error: message };
  } finally {
    if (win !== undefined && !win.isDestroyed()) win.destroy();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withHiddenPrintWindow<T>(
  html: string,
  fn: (win: BrowserWindow) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'kaijuan-print-doc-'));
  const htmlPath = join(dir, 'doc-print.html');
  let win: BrowserWindow | undefined;
  try {
    writeFileSync(htmlPath, html, 'utf8');
    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    await win.loadFile(htmlPath);
    await win.webContents.executeJavaScript(
      `Promise.all([
        document.fonts ? document.fonts.ready : Promise.resolve(),
        ...Array.from(document.images).map((img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; }))
      ]).then(() => true)`,
    );
    return await fn(win);
  } finally {
    if (win !== undefined && !win.isDestroyed()) win.destroy();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 表格真机打印：将排版后的 HTML 交给隐藏沙箱窗口调起系统打印框。 */
export async function printSheetWorkbook(request: PrintSheetRequest, log: Logger): Promise<PrintResult> {
  const doc = buildSheetPrintHtml(request.workbook, request.options, request.title);
  if (doc.sheetCount === 0) return { ok: false, error: '没有可打印的工作表' };

  try {
    const outcome = await withHiddenPrintWindow(doc.html, (win) =>
      new Promise<PrintResult>((resolvePrint) => {
        win.webContents.print(
          {
            silent: false,
            printBackground: true,
            landscape: doc.landscape,
            pageSize: doc.paperSize,
          },
          (success, failureReason) => {
            if (success) {
              resolvePrint({ ok: true });
            } else if (failureReason === 'cancelled' || failureReason === 'canceled') {
              resolvePrint({ ok: false, cancelled: true });
            } else {
              resolvePrint({ ok: false, error: failureReason || '打印未完成' });
            }
          },
        );
      }),
    );

    if (outcome.ok) log.info(`打印表格完成 ${request.title}（${doc.sheetCount} 个工作表）`);
    else if (!outcome.cancelled) log.error(`打印表格失败 ${request.title}`, outcome.error);
    return outcome;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`打印表格异常 ${request.title}`, err);
    return { ok: false, error: message };
  }
}

/** 将工作簿渲染为矢量 PDF 字节（Chromium printToPDF，文字可选中可检索）。 */
export async function renderSheetToPdfBytes(
  workbook: UniverWorkbookData,
  options: SheetPrintOptions,
  title: string,
): Promise<{ bytes: Uint8Array; sheetCount: number }> {
  const doc = buildSheetPrintHtml(workbook, options, title);
  if (doc.sheetCount === 0) throw new Error('没有可导出的工作表');

  const pdfBuffer = await withHiddenPrintWindow(doc.html, (win) =>
    win.webContents.printToPDF({
      landscape: doc.landscape,
      pageSize: doc.paperSize,
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    }),
  );
  return { bytes: new Uint8Array(pdfBuffer), sheetCount: doc.sheetCount };
}

/** 表格一键导出为矢量 PDF，原子落盘且绝不覆盖源文件。 */
export async function exportSheetWorkbookToPdf(
  request: ExportSheetPdfRequest,
  log: Logger,
): Promise<ExportSheetPdfResult> {
  try {
    let targetPath = request.outputPath?.trim();
    if (!targetPath) {
      const picked = await dialog.showSaveDialog({
        title: '导出为 PDF',
        defaultPath: request.defaultPath,
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: false, cancelled: true };
      }
      targetPath = picked.filePath;
    }

    if (!targetPath.toLowerCase().endsWith('.pdf')) {
      targetPath = `${targetPath}.pdf`;
    }

    if (request.sourcePath && resolve(targetPath).toLowerCase() === resolve(request.sourcePath).toLowerCase()) {
      return { ok: false, error: '输出路径不能覆盖源文件，请选择其他文件名' };
    }

    const { bytes, sheetCount } = await renderSheetToPdfBytes(request.workbook, request.options, request.title);
    const writeRes = atomicWriteFile(targetPath, bytes, { force: true });
    if (!writeRes.ok) {
      const errMsg = writeRes.reason === 'external-conflict' ? '文件冲突' : writeRes.error;
      log.error(`导出表格 PDF 写盘失败 ${targetPath}`, errMsg);
      return { ok: false, error: errMsg };
    }

    log.info(`表格导出 PDF 完成 ${writeRes.path}（${sheetCount} 个工作表，${bytes.byteLength} 字节）`);
    return {
      ok: true,
      outputPath: writeRes.path,
      name: basename(writeRes.path),
      bytes: bytes.byteLength,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`表格导出 PDF 异常 ${request.title}`, err);
    return { ok: false, error: message };
  }
}

/** 文字文档真机打印：将排版后的 HTML 交给隐藏沙箱窗口调起系统打印框。 */
export async function printWordDocument(request: PrintWordRequest, log: Logger): Promise<PrintResult> {
  const doc = buildWordPrintHtml(request.html, request.ast, request.options, request.title);
  try {
    const outcome = await withHiddenPrintWindow(doc.html, (win) =>
      new Promise<PrintResult>((resolvePrint) => {
        win.webContents.print(
          {
            silent: false,
            printBackground: true,
            landscape: doc.landscape,
            pageSize: doc.paperSize,
          },
          (success, failureReason) => {
            if (success) {
              resolvePrint({ ok: true });
            } else if (failureReason === 'cancelled' || failureReason === 'canceled') {
              resolvePrint({ ok: false, cancelled: true });
            } else {
              resolvePrint({ ok: false, error: failureReason || '打印未完成' });
            }
          },
        );
      }),
    );

    if (outcome.ok) log.info(`打印文字文档完成 ${request.title}`);
    else if (!outcome.cancelled) log.error(`打印文字文档失败 ${request.title}`, outcome.error);
    return outcome;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`打印文字文档异常 ${request.title}`, err);
    return { ok: false, error: message };
  }
}

/** 将文字文档渲染为矢量 PDF 字节（Chromium printToPDF，中文与表格可选中可检索）。 */
export async function renderWordToPdfBytes(
  html: string,
  ast: KaijuanDocAst,
  options: WordPrintOptions,
  title: string,
): Promise<Uint8Array> {
  const doc = buildWordPrintHtml(html, ast, options, title);
  const pdfBuffer = await withHiddenPrintWindow(doc.html, (win) =>
    win.webContents.printToPDF({
      landscape: doc.landscape,
      pageSize: doc.paperSize,
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    }),
  );
  return new Uint8Array(pdfBuffer);
}

/** 文字文档一键导出为矢量 PDF，原子落盘且绝不覆盖源文件。 */
export async function exportWordDocumentToPdf(
  request: ExportWordPdfRequest,
  log: Logger,
): Promise<ExportWordPdfResult> {
  try {
    let targetPath = request.outputPath?.trim();
    if (!targetPath) {
      const picked = await dialog.showSaveDialog({
        title: '导出为 PDF',
        defaultPath: request.defaultPath,
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: false, cancelled: true };
      }
      targetPath = picked.filePath;
    }

    if (!targetPath.toLowerCase().endsWith('.pdf')) {
      targetPath = `${targetPath}.pdf`;
    }

    if (request.sourcePath && resolve(targetPath).toLowerCase() === resolve(request.sourcePath).toLowerCase()) {
      return { ok: false, error: '输出路径不能覆盖源文件，请选择其他文件名' };
    }

    const bytes = await renderWordToPdfBytes(request.html, request.ast, request.options, request.title);
    const writeRes = atomicWriteFile(targetPath, bytes, { force: true });
    if (!writeRes.ok) {
      const errMsg = writeRes.reason === 'external-conflict' ? '文件冲突' : writeRes.error;
      log.error(`导出文字 PDF 写盘失败 ${targetPath}`, errMsg);
      return { ok: false, error: errMsg };
    }

    log.info(`文字导出 PDF 完成 ${writeRes.path}（${bytes.byteLength} 字节）`);
    return {
      ok: true,
      outputPath: writeRes.path,
      name: basename(writeRes.path),
      bytes: bytes.byteLength,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`文字导出 PDF 异常 ${request.title}`, err);
    return { ok: false, error: message };
  }
}
