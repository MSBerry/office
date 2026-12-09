// 设计 §7.1：打印必须用 PDFium 渲染出的页面图像交给隐藏窗口调系统打印框，
// 绝不把原 PDF 交给 Chromium 内置 PDF 打印机（那会换引擎导致所见非所得）。
import { BrowserWindow } from 'electron';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrintImagesRequest, PrintPageImage, PrintResult } from '../shared/ipc.ts';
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
