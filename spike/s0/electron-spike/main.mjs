/**
 * S0 Electron 真机实测主进程（覆盖 S0 #2, #3, #5, #8）：
 * - 注册与生产一致的 app:// 协议与 CSP 头，检验 Univer + React 19 + Tailwind 4 无拦截
 * - 提供 IPC 加载 formulas-suite.xlsx 与 big-100k-formulas.xlsx
 * - 执行 S0 #8：隐藏窗口加载 styles-matrix.xlsx 打印 HTML → webContents.printToPDF()
 */
import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { xlsxBufferToUniver, univerToXlsxBytes } from '../xlsx_to_univer.ts';
import { renderFirstSheetToPrintHtml } from '../print_html.ts';

const SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:\\tmp\\kaijuan-samples', 'sheets');
const OUT_DIR = join(SAMPLES, '_s0_out');
mkdirSync(OUT_DIR, { recursive: true });

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST_DIR = resolve(HERE, 'dist');

// 与 src/main/protocol.ts 保持完全一致的 CSP
const CSP = [
  "default-src 'self' app:",
  "script-src 'self' app: blob: 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: kaijuan-file:",
  "connect-src 'self' app: kaijuan-file: data: blob:",
  "worker-src 'self' app: blob:",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

app.on('window-all-closed', () => {});

const cspViolations = [];
const consoleErrors = [];

async function runPrintToPdfTest() {
  const srcBuf = readFileSync(join(SAMPLES, 'generated/styles-matrix.xlsx'));
  const t0 = performance.now();
  const html = await renderFirstSheetToPrintHtml(srcBuf);
  const htmlPath = join(OUT_DIR, 's0_print_test.html');
  writeFileSync(htmlPath, html, 'utf8');

  const printWin = new BrowserWindow({
    show: false,
    width: 1200,
    height: 800,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await printWin.loadFile(htmlPath);
  const pdfBuf = await printWin.webContents.printToPDF({
    landscape: true,
    printBackground: true,
    pageSize: 'A4',
    margins: { marginType: 'default' },
  });
  printWin.destroy();
  const outPdf = join(OUT_DIR, 's0_print_test.pdf');
  writeFileSync(outPdf, pdfBuf);
  return {
    outPdf,
    bytes: pdfBuf.byteLength,
    ms: Math.round(performance.now() - t0),
  };
}

app.whenReady().then(async () => {
  protocol.handle('app', async (request) => {
    try {
      const pathname = new URL(request.url).pathname;
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const target = join(DIST_DIR, rel);
      const upstream = await net.fetch(pathToFileURL(target).toString());
      const headers = new Headers(upstream.headers);
      headers.set('Content-Security-Policy', CSP);
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (err) {
      console.error('app:// handler error:', request.url, err);
      return new Response('internal error', { status: 500 });
    }
  });

  // 先跑 S0 #8 打印导出 PDF
  const printResult = await runPrintToPdfTest();

  ipcMain.handle('s0:load-sample-data', async (_ev, name) => {
    const fileMap = {
      'formulas-suite': join(SAMPLES, 'generated/formulas-suite.xlsx'),
      'big-100k': join(SAMPLES, 'generated/big-100k-formulas.xlsx'),
    };
    const filePath = fileMap[name];
    const buf = readFileSync(filePath);
    const t0 = performance.now();
    const data = await xlsxBufferToUniver(buf, name, name);
    const parseMs = Math.round(performance.now() - t0);
    return { parseMs, data };
  });

  ipcMain.handle('s0:save-formula-result', async (_ev, workbookData) => {
    const bytes = await univerToXlsxBytes(workbookData);
    const outPath = join(OUT_DIR, 's0_formulas_roundtrip.xlsx');
    writeFileSync(outPath, bytes);
    return { outPath, bytes: bytes.byteLength };
  });

  ipcMain.handle('s0:memory-mb', () => {
    const metrics = app.getAppMetrics();
    let totalKB = 0;
    let rendererKB = 0;
    for (const m of metrics) {
      const ws = m.memory?.workingSetSize ?? 0;
      totalKB += ws;
      if (m.type === 'Tab') rendererKB += ws;
    }
    return {
      totalWorkingSetMB: Math.round(totalKB / 1024),
      rendererWorkingSetMB: Math.round(rendererKB / 1024),
    };
  });

  let mainWin;
  ipcMain.handle('s0:report-done', (_ev, report) => {
    const full = {
      ...report,
      cspViolations,
      consoleErrors,
      s08_printPdf: printResult,
    };
    const outJson = join(OUT_DIR, 'electron_spike_report.json');
    writeFileSync(outJson, JSON.stringify(full, null, 2), 'utf8');
    console.log('=== S0 ELECTRON SPIKE REPORT ===');
    console.log(JSON.stringify(full, null, 2));
    setTimeout(() => {
      mainWin?.destroy();
      app.quit();
    }, 100);
  });

  mainWin = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: {
      preload: resolve(HERE, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWin.webContents.on('console-message', (_ev, level, message) => {
    if (message.includes('Content Security Policy')) cspViolations.push(message);
    if (level >= 3) consoleErrors.push(message);
  });

  await mainWin.loadURL('app://kaijuan/index.html');
}).catch((err) => {
  console.error('S0 Electron spike fatal error:', err);
  app.exit(1);
});
