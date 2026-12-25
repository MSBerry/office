// M1b + M2 端到端冒烟：外壳窗口/首页/合并入口、阅读器基础操作、页面整理、撤销重做、原子保存、脏标签拦截与签名警告。
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { imagesToPdfBytes } from '../../src/main/images-to-pdf.ts';
import { writeSheetRecoverySnapshot, writeWordRecoverySnapshot } from '../../src/main/recovery.ts';
import { createBlankWorkbookData } from '../../src/shared/sheets.ts';
import { createBlankWordAst } from '../../src/shared/word.ts';
import { RES_CONDITIONAL_FORMATTING, RES_DATA_VALIDATION, RES_FILTER, RES_NOTE, xlsxBytesToUniver } from '../../src/sheets-io/index.ts';
import { docxBytesToAst } from '../../src/word-io/index.ts';
import { decodeTextSmart } from '../../src/word-io/text-io.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const ARXIV_PDF = join(SAMPLES, 'public', 'arxiv-attention.pdf');
const CONTRACT_PDF = join(SAMPLES, 'wps', 'contract.pdf');
const SIGNED_PDF = join(SAMPLES, 'generated', 'signed.pdf');
const SCAN_JPG = join(SAMPLES, 'scans', 'scan-01.jpg');
const SCAN_TXT = join(SAMPLES, 'scans', 'scan-01.txt');
const SHEETS_CHART_XLSX = join(SAMPLES, 'sheets', 'wps', 'wps-chart.xlsx');
const SHEETS_STYLES_XLSX = join(SAMPLES, 'sheets', 'generated', 'styles-matrix.xlsx');
const SHEETS_ADVANCED_XLSX = join(SAMPLES, 'sheets', 'generated', 'advanced-features.xlsx');
const SHEETS_FORMULAS_XLSX = join(SAMPLES, 'sheets', 'generated', 'formulas-suite.xlsx');
const SHEETS_GBK_CSV = join(SAMPLES, 'sheets', 'csv', 'gbk-sales.csv');
const WORD_STYLES_DOCX = join(SAMPLES, 'word', 'generated', 'styles-matrix.docx');
const WORD_LONG_100P_DOCX = join(SAMPLES, 'word', 'generated', 'long-100p.docx');
const WORD_TRACK_CHANGES_DOCX = join(SAMPLES, 'word', 'edge', 'with-track-changes.docx');

async function launchIsolated(extraArgs: string[] = []) {
  const userDataDir = mkdtempSync(join(tmpdir(), 'kaijuan-e2e-'));
  const app = await electron.launch({
    args: ['out/main/index.cjs', `--user-data-dir=${userDataDir}`, ...extraArgs],
    // 不让 E2E 去连 GitHub 查更新：离线环境会拖慢并产生无关报错
    env: { ...process.env, KAIJUAN_E2E: '1' },
  });
  return {
    app,
    async cleanup() {
      await app.close();
      rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

test('启动后首页出现含合并入口，自绘最大化按钮可控窗口，关于弹窗可读版本与许可声明', async () => {
  const { app, cleanup } = await launchIsolated();
  try {
    const win = await app.firstWindow();

    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await expect(win.getByTestId('btn-open-file')).toBeVisible();
    await expect(win.getByTestId('btn-new-sheet')).toBeVisible();
    await expect(win.getByTestId('btn-open-merge')).toBeVisible();
    await expect(win.getByTestId('btn-open-images-to-pdf')).toBeVisible();
    await expect(win.getByTestId('btn-open-batch-compress')).toBeVisible();

    const isMaximized = (): Promise<boolean> =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized() ?? false);

    expect(await isMaximized()).toBe(false);
    await win.getByRole('button', { name: '最大化' }).click();
    await expect.poll(isMaximized, { timeout: 10_000 }).toBe(true);
    await win.getByRole('button', { name: '还原' }).click();
    await expect.poll(isMaximized, { timeout: 10_000 }).toBe(false);

    // 验证版本号与第三方许可声明（设计 §9）
    const version = await app.evaluate(({ app: electronApp }) => electronApp.getVersion());
    await win.getByRole('button', { name: '关于与更新' }).click();
    await expect(win.getByRole('dialog', { name: '关于开卷办公' })).toBeVisible();
    await expect(win.getByRole('dialog').getByText(version, { exact: false })).toBeVisible();
    await win.getByRole('button', { name: '关闭关于弹窗' }).click();
  } finally {
    await cleanup();
  }
});

test('打开 PDF 后显示全部 5 个功能区标签，支持目录跳转、Ctrl+F 搜索与关闭标签回首页', async () => {
  if (!existsSync(ARXIV_PDF) || !existsSync(CONTRACT_PDF)) {
    console.warn(`[test:e2e] 跳过阅读器样本用例：样本目录不存在（${SAMPLES}）`);
    test.skip();
    return;
  }

  const { app, cleanup } = await launchIsolated([ARXIV_PDF]);
  try {
    const win = await app.firstWindow();

    // 1. 等文档渲染完成并核对状态栏页数与功能区标签
    await expect(win.getByTestId('status-page')).toContainText('共 15 页', { timeout: 20_000 });
    await expect(win.locator('[data-testid^="ribbon-tab-"]')).toHaveText(['开始', '批注', '页面', '转换', '保护']);

    // 2. 切到目录面板并点击书签跳转
    await win.locator('aside').getByRole('button', { name: '目录' }).click();
    await expect(win.getByTestId('outline-panel')).toBeVisible();
    const outlineBtn = win.getByTestId('outline-panel').getByRole('button', { name: 'Model Architecture', exact: true });
    await expect(outlineBtn).toBeVisible({ timeout: 10_000 });
    await outlineBtn.click();
    await expect(win.getByLabel('当前页码')).toHaveValue('2', { timeout: 10_000 });

    // 3. Ctrl+F 搜索 "Transformer"，命中数应与 MuPDF 一致（28 处）
    await win.keyboard.press('Control+f');
    await expect(win.getByTestId('search-bar')).toBeVisible();
    await win.getByLabel('查找文字').fill('Transformer');
    await expect(win.getByTestId('search-counter')).toHaveText('1 / 28', { timeout: 15_000 });
    await win.getByLabel('下一个匹配').click();
    await expect(win.getByTestId('search-counter')).toHaveText('2 / 28');
    await win.getByLabel('关闭搜索').click();

    // 4. 视图模式与缩放切换
    await win.getByRole('button', { name: '双页' }).click();
    await win.getByRole('button', { name: '整页' }).click();

    // 5. 关闭当前文档标签（Ctrl+W）回到首页，最近文件出现刚打开的文档
    await win.keyboard.press('Control+w');
    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await expect(win.getByText('arxiv-attention.pdf', { exact: true })).toBeVisible();
  } finally {
    await cleanup();
  }
});

test('M2 页面整理、撤销重做、Ctrl+S 原子保存持久化、未保存关闭确认与后台拆分', async () => {
  if (!existsSync(CONTRACT_PDF)) {
    console.warn(`[test:e2e] 跳过 M2 页面整理用例：样本不存在（${CONTRACT_PDF}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m2-e2e-'));
  const workPdf = join(workDir, 'contract-edit.pdf');
  copyFileSync(CONTRACT_PDF, workPdf);

  const { app, cleanup } = await launchIsolated([workPdf]);
  try {
    const win = await app.firstWindow();

    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });
    await win.getByTestId('ribbon-tab-page').click();

    // 1. 插入空白页 → 页数变 4，标签出现未保存圆点 •
    await win.getByTestId('btn-insert-blank').click();
    await expect(win.getByTestId('status-page')).toContainText('共 4 页', { timeout: 10_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();

    // 2. Ctrl+Z 撤销回原状 → 页数回 3，未保存圆点消失；Ctrl+Y 重做 → 页数变 4，圆点恢复
    await win.keyboard.press('Control+z');
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 10_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    await win.keyboard.press('Control+y');
    await expect(win.getByTestId('status-page')).toContainText('共 4 页', { timeout: 10_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();

    // 3. Ctrl+S 原子保存 → 成功提示出现，圆点消失
    await win.keyboard.press('Control+s');
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 4. 在弹窗里跑真实 utilityProcess 拆分（每 2 页一份 → 4 页拆成 2 份）
    await win.getByTestId('btn-split-doc').click();
    await expect(win.getByTestId('split-dialog')).toBeVisible();
    await win.getByTestId('split-dialog').locator('input[type="number"]').fill('2');
    await win.getByTestId('split-dialog').getByRole('button', { name: '开始拆分' }).click();
    await expect(win.getByTestId('split-dialog')).toContainText('拆分完成，共生成 2 个文件', { timeout: 30_000 });
    await win.getByTestId('split-dialog').getByRole('button', { name: '关闭' }).click();

    const splitFiles = readdirSync(workDir).filter((f) => f.includes('_拆分_') && f.endsWith('.pdf'));
    expect(splitFiles).toHaveLength(2);

    // 5. 关闭已保存的标签应直接回到首页，重开后仍为 4 页
    await win.keyboard.press('Control+w');
    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await win.getByText('contract-edit.pdf', { exact: true }).click();
    await expect(win.getByTestId('status-page')).toContainText('共 4 页', { timeout: 20_000 });

    // 6. 再做一次未保存修改后按 Ctrl+W，应弹出「关闭前是否保存改动？」对话框
    await win.getByTestId('ribbon-tab-page').click();
    await win.getByTestId('btn-insert-blank').click();
    await expect(win.getByTestId('status-page')).toContainText('共 5 页', { timeout: 10_000 });
    await win.keyboard.press('Control+w');
    await expect(win.getByTestId('dialog-close-dirty')).toBeVisible();
    await win.getByTestId('btn-close-discard').click();
    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('M2 带数字签名 PDF 修改页面结构后保存前弹出签名失效警告', async () => {
  if (!existsSync(SIGNED_PDF)) {
    console.warn(`[test:e2e] 跳过签名警告用例：样本不存在（${SIGNED_PDF}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m2-sig-'));
  const workSigned = join(workDir, 'signed-copy.pdf');
  copyFileSync(SIGNED_PDF, workSigned);

  const { app, cleanup } = await launchIsolated([workSigned]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('status-page')).toContainText('共 ', { timeout: 20_000 });
    await win.getByTestId('ribbon-tab-page').click();
    await win.getByTestId('btn-rotate-cw').click();
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();

    await win.keyboard.press('Control+s');
    await expect(win.getByTestId('dialog-signature-warning')).toBeVisible({ timeout: 10_000 });
    await win.getByTestId('dialog-signature-warning').getByRole('button', { name: '仍要覆盖保存' }).click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('M3 签名图案保存压平固定、文字水印与页码写入后重开可搜到', async () => {
  if (!existsSync(CONTRACT_PDF)) {
    console.warn(`[test:e2e] 跳过 M3 标注与签名用例：样本不存在（${CONTRACT_PDF}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m3-e2e-'));
  const workPdf = join(workDir, 'contract-m3.pdf');
  copyFileSync(CONTRACT_PDF, workPdf);

  const { app, cleanup } = await launchIsolated([workPdf]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });

    // 1. 切到「批注」标签，用文字生成签名图案并放到当前页
    await win.getByTestId('ribbon-tab-annotate').click();
    await win.getByTestId('btn-open-signature').click();
    await expect(win.getByTestId('signature-dialog')).toContainText('这是签名图案，不是带证书的数字签名');
    await win.getByTestId('sig-tab-text').click();
    await win.getByTestId('sig-text-input').fill('张三');
    await win.getByTestId('btn-place-signature').click();
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible({ timeout: 10_000 });

    // 2. 打开右侧批注列表，应出现「签名图案（待保存固定）」
    await win.getByTestId('btn-toggle-annotations').click();
    await expect(win.getByTestId('annotations-panel')).toBeVisible();
    await expect(win.getByTestId('annotation-list-item')).toHaveCount(1, { timeout: 10_000 });
    await expect(win.getByTestId('annotations-panel')).toContainText('签名图案（待保存固定）');

    // 3. 按 Ctrl+S 保存 → 签名被压平写入页面内容，批注列表中不再残留可拖动图章
    await win.keyboard.press('Control+s');
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);
    await expect(win.getByTestId('annotation-list-item')).toHaveCount(0, { timeout: 10_000 });

    // 4. 添加中文文字水印与中文页码，再按 Ctrl+S 保存
    await win.getByTestId('btn-open-watermark').click();
    await expect(win.getByTestId('watermark-dialog')).toBeVisible();
    await win.getByTestId('watermark-text-input').fill('开卷机密水印');
    await win.getByTestId('btn-apply-watermark').click();
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible({ timeout: 15_000 });

    await win.getByTestId('btn-open-page-numbers').click();
    await expect(win.getByTestId('page-number-dialog')).toBeVisible();
    await win.getByTestId('btn-apply-page-numbers').click();
    await expect(win.getByTestId('toast-success')).toContainText('页码已写入', { timeout: 15_000 });

    await win.keyboard.press('Control+s');
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 5. 关闭标签后重开，Ctrl+F 搜索中文水印与页码均命中
    await win.keyboard.press('Control+w');
    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await win.getByText('contract-m3.pdf', { exact: true }).click();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });

    await win.keyboard.press('Control+f');
    await win.getByLabel('查找文字').fill('开卷机密水印');
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('查找文字').fill('第 1 页 共 3 页');
    await expect(win.getByTestId('search-counter')).toHaveText('1 / 1', { timeout: 15_000 });
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('M4 PDF 转图片、压缩提示与 qpdf 加密/打开输密码/去密码全链路', async () => {
  if (!existsSync(CONTRACT_PDF)) {
    console.warn(`[test:e2e] 跳过 M4 转换与加密用例：样本不存在（${CONTRACT_PDF}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m4-e2e-'));
  const workPdf = join(workDir, 'contract-m4.pdf');
  copyFileSync(CONTRACT_PDF, workPdf);

  const { app, cleanup } = await launchIsolated([workPdf]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });

    // 1. 切到「转换」标签，导出 3 页 PNG 图片
    await win.getByTestId('ribbon-tab-convert').click();
    await win.getByTestId('btn-pdf-to-images').click();
    await expect(win.getByTestId('pdf-to-images-dialog')).toBeVisible();
    await win.getByTestId('btn-start-pdf-to-images').click();
    await expect(win.getByTestId('pdf-to-images-dialog')).toContainText('共导出 3 张图片', { timeout: 30_000 });
    await win.getByTestId('pdf-to-images-dialog').getByRole('button', { name: '关闭' }).click();

    const exportedPngs = readdirSync(workDir).filter((f) => f.startsWith('contract-m4_') && f.endsWith('.png'));
    expect(exportedPngs).toHaveLength(3);

    // 2. 压缩当前纯文字合同，应识别或给出明确结果
    await win.getByTestId('btn-compress-current').click();
    await expect(win.getByTestId('compress-dialog')).toBeVisible();
    await win.getByTestId('btn-start-compress').click();
    await expect(win.getByTestId('compress-dialog')).toContainText('contract-m4.pdf', { timeout: 20_000 });
    await win.getByTestId('compress-dialog').getByRole('button', { name: '关闭' }).click();

    // 3. 切到「保护」标签，用 qpdf AES-256 加密，再直接在应用内打开并输入密码解锁
    await win.getByTestId('ribbon-tab-protect').click();
    await win.getByTestId('btn-encrypt-pdf').click();
    await expect(win.getByTestId('protect-dialog-encrypt')).toContainText('只设权限密码时，文件内容并没有加密');
    await win.getByTestId('input-open-password').fill('kaijuan-m4-pw');
    await win.getByTestId('btn-submit-protect').click();
    await expect(win.getByTestId('protect-dialog-encrypt')).toContainText('加密完成', { timeout: 20_000 });
    await win.getByTestId('protect-dialog-encrypt').getByRole('button', { name: '打开新文件' }).click();

    // 打开加密后的文件应出现密码框，输入正确密码后解锁并显示 3 页
    await expect(win.getByText('文档受密码保护')).toBeVisible({ timeout: 15_000 });
    await win.getByPlaceholder('输入打开密码').fill('kaijuan-m4-pw');
    await win.getByRole('button', { name: '打开', exact: true }).click();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });

    // 4. 对加密文件执行「去除密码」，打开去密码后的文件无需密码直接渲染 3 页
    await win.getByTestId('btn-decrypt-pdf').click();
    await expect(win.getByTestId('protect-dialog-decrypt')).toBeVisible();
    await win.getByTestId('input-decrypt-password').fill('kaijuan-m4-pw');
    await win.getByTestId('btn-submit-protect').click();
    await expect(win.getByTestId('protect-dialog-decrypt')).toContainText('已去除密码', { timeout: 20_000 });
    await win.getByTestId('protect-dialog-decrypt').getByRole('button', { name: '打开新文件' }).click();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 20_000 });
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('M5 离线 OCR 识别纯图扫描件写隐形文字层后可 Ctrl+F 搜索，且二次识别自动跳过已有文字页', async () => {
  if (!existsSync(SCAN_JPG) || !existsSync(SCAN_TXT)) {
    console.warn(`[test:e2e] 跳过 M5 OCR 用例：扫描样本不存在（${SCAN_JPG}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m5-e2e-'));
  const scanPdf = join(workDir, 'scan-m5.pdf');
  const pdfBytes = await imagesToPdfBytes([SCAN_JPG], { pageSize: 'a4', marginMm: 0 });
  writeFileSync(scanPdf, pdfBytes);

  // 从真值文本中挑一个长度 ≥ 4 的中文短语作为搜索词
  const truth = readFileSync(SCAN_TXT, 'utf8');
  const probeMatch = truth.match(/[\u4e00-\u9fa5]{4,6}/);
  const probe = probeMatch?.[0] ?? '合同';

  const { app, cleanup } = await launchIsolated([scanPdf]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('status-page')).toContainText('共 1 页', { timeout: 20_000 });

    // 1. 切到「转换」标签 → 打开 OCR 弹窗 → 开始离线识别
    await win.getByTestId('ribbon-tab-convert').click();
    await win.getByTestId('btn-open-ocr').click();
    await expect(win.getByTestId('ocr-dialog')).toBeVisible();
    await win.getByTestId('btn-start-ocr').click();
    await expect(win.getByTestId('ocr-result-box')).toContainText('识别完成：识别 1 页', { timeout: 60_000 });

    // 2. 打开识别后的 PDF，Ctrl+F 搜索真值中文短语应命中
    await win.getByTestId('ocr-result-box').getByRole('button', { name: '打开识别后的 PDF' }).click();
    await expect(win.getByTestId('status-page')).toContainText('共 1 页', { timeout: 20_000 });
    await win.keyboard.press('Control+f');
    await win.getByLabel('查找文字').fill(probe);
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('关闭搜索').click();

    // 3. 对已经含文字层的 PDF 再次点击 OCR，默认勾选跳过已有文字页应自动跳过 1 页
    await win.getByTestId('btn-open-ocr').click();
    await win.getByTestId('btn-start-ocr').click();
    await expect(win.getByTestId('ocr-result-box')).toContainText('均已有可搜索文字', { timeout: 15_000 });
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('S1 外壳双模块：新建空白表格、打开含图表 WPS .xlsx 触发防误覆盖保护、原子保存与混开 PDF 标签', async () => {
  if (!existsSync(SHEETS_CHART_XLSX) || !existsSync(SHEETS_STYLES_XLSX) || !existsSync(SHEETS_GBK_CSV)) {
    console.warn(`[test:e2e] 跳过 S1 表格用例：表格样本不存在（${SHEETS_CHART_XLSX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s1-e2e-'));
  const chartCopy = join(workDir, 'chart-s1.xlsx');
  const stylesCopy = join(workDir, 'styles-s1.xlsx');
  copyFileSync(SHEETS_CHART_XLSX, chartCopy);
  copyFileSync(SHEETS_STYLES_XLSX, stylesCopy);

  // 1. 启动参数直接打开含图表的真 WPS .xlsx，验证绿标标签、Univer 画布渲染、防误覆盖提醒与弹窗拦截
  const { app, cleanup } = await launchIsolated([chartCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(1);
    await expect(win.getByTestId('sheets-unsupported-banner')).toContainText('图表');

    // 验证 Univer 主网格画布正常渲染（宽 > 400、高 > 200，无 Tailwind 样式塌陷）
    const measureMainCanvas = async (): Promise<{ w: number; h: number }> => {
      const canvases = await win.locator('[data-testid="sheets-workspace"] canvas').all();
      let best = { w: 0, h: 0 };
      for (const c of canvases) {
        const box = await c.boundingBox();
        if (box && box.width * box.height > best.w * best.h) {
          best = { w: Math.round(box.width), h: Math.round(box.height) };
        }
      }
      return best;
    };
    await expect.poll(async () => (await measureMainCanvas()).h, { timeout: 15_000 }).toBeGreaterThan(200);
    const canvasBox = await measureMainCanvas();
    expect(canvasBox.w).toBeGreaterThan(400);
    expect(canvasBox.h).toBeGreaterThan(200);

    // 点击保存 → 必须先弹出「直接覆盖可能丢失原文件中的复杂对象」确认窗，点取消不覆盖
    await win.getByTestId('sheets-btn-save').click();
    await expect(win.getByTestId('dialog-sheets-unsupported')).toContainText('图表');
    await win.getByTestId('dialog-sheets-unsupported').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('dialog-sheets-unsupported')).toHaveCount(0);

    // 2. 点击标签栏「+」新建空白表格 → 单 Univer 多 Unit 切换，标签数变为 2，且未编辑时无脏点
    await win.getByTestId('tab-new-sheet').click();
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(2);
    await expect(win.locator('[data-kind="sheets"]').nth(1)).toContainText('未命名表格 1.xlsx');
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 3. 切回首页，验证最近文件出现「表格」徽标
    await win.getByTestId('tab-home').click();
    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await expect(win.getByRole('main').getByText('chart-s1.xlsx', { exact: true })).toBeVisible();
  } finally {
    await cleanup();
  }

  // 4. 启动参数打开普通样式 .xlsx，测试原子覆盖保存成功且文件仍有效
  const run2 = await launchIsolated([stylesCopy]);
  try {
    const win = await run2.app.firstWindow();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.getByTestId('sheets-unsupported-banner')).toHaveCount(0);
    await win.getByTestId('sheets-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    expect(readFileSync(stylesCopy).byteLength).toBeGreaterThan(2000);
  } finally {
    await run2.cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('S2 GB18030 CSV 打开与导出编码弹窗、表格崩溃恢复横幅一键恢复并保存清理', async () => {
  if (!existsSync(SHEETS_GBK_CSV)) {
    console.warn(`[test:e2e] 跳过 S2 用例：CSV 样本不存在（${SHEETS_GBK_CSV}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s2-e2e-'));
  const gbkCopy = join(workDir, 'gbk-s2.csv');
  const recTargetXlsx = join(workDir, 'recovered-s2.xlsx');
  copyFileSync(SHEETS_GBK_CSV, gbkCopy);

  // 1. 打开 GB18030 CSV：验证格式标显示 CSV (gb18030)，且「导出 CSV」弹窗可选 UTF-8 BOM / GB18030
  const runCsv = await launchIsolated([gbkCopy]);
  try {
    const win = await runCsv.app.firstWindow();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.getByTestId('sheets-workspace')).toContainText('CSV (gb18030)');
    await win.getByTestId('sheets-btn-export-csv').click();
    await expect(win.getByTestId('dialog-export-csv')).toBeVisible();
    await expect(win.getByTestId('select-csv-encoding')).toHaveValue('utf-8-bom');
    await win.getByTestId('dialog-export-csv').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('dialog-export-csv')).toHaveCount(0);
  } finally {
    await runCsv.cleanup();
  }

  // 2. 预埋一份表格 gzip 崩溃恢复副本 → 启动应弹出恢复横幅 → 点「恢复」载入脏标表格 → 点「保存」原子落盘并清除恢复副本
  const userDataDir = mkdtempSync(join(tmpdir(), 'kaijuan-s2-rec-ud-'));
  const recDir = join(userDataDir, 'recovery');
  const wb = createBlankWorkbookData('sheet-crash-1', 'recovered-s2.xlsx');
  wb.sheets.sheet_0!.cellData = { 0: { 0: { v: '恢复验证', t: 1 }, 1: { v: 2026, t: 2 } } };
  const snap = writeSheetRecoverySnapshot(
    recDir,
    {
      docId: 'sheet-crash-1',
      kind: 'sheets',
      originalPath: recTargetXlsx,
      name: 'recovered-s2.xlsx',
      savedAt: Date.now(),
      structuralEdit: false,
      untitled: false,
      sourceFormat: 'xlsx',
    },
    wb,
  );

  const app = await electron.launch({
    args: ['out/main/index.cjs', `--user-data-dir=${userDataDir}`],
    env: { ...process.env, KAIJUAN_E2E: '1' },
  });
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('recovery-banner')).toBeVisible({ timeout: 15_000 });
    await expect(win.getByTestId('recovery-banner')).toContainText('recovered-s2.xlsx');
    await win.getByTestId('recovery-banner').getByRole('button', { name: '恢复' }).click();

    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();

    await win.getByTestId('sheets-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);
    expect(existsSync(recTargetXlsx)).toBe(true);
    expect(existsSync(snap.backupPath)).toBe(false);
  } finally {
    await app.close();
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('S3 全量高阶表格 Preset 加载、查找替换唤起与筛选/条件格式/数据验证/批注保存无损回写', async () => {
  if (!existsSync(SHEETS_ADVANCED_XLSX)) {
    console.warn(`[test:e2e] 跳过 S3 用例：样本不存在（${SHEETS_ADVANCED_XLSX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s3-e2e-'));
  const advCopy = join(workDir, 'advanced-s3.xlsx');
  copyFileSync(SHEETS_ADVANCED_XLSX, advCopy);

  const { app, cleanup } = await launchIsolated([advCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.getByTestId('sheets-btn-find')).toBeVisible();

    // 点击「查找替换」唤起 Univer 查找面板，且不得误标未保存
    await win.getByTestId('sheets-btn-find').click();
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 触发保存并验证磁盘写回的 .xlsx 完整保留全部高级 OOXML 资源
    await win.getByTestId('sheets-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });

    const saved = await xlsxBytesToUniver(new Uint8Array(readFileSync(advCopy)), 'check', 'advanced-s3.xlsx');
    const names = (saved.resources ?? []).map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([RES_FILTER, RES_DATA_VALIDATION, RES_CONDITIONAL_FORMATTING, RES_NOTE]),
    );
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('S4 表格打印弹窗、一键导出矢量 PDF 并在本应用打开检索中文、首页按类型筛选与表格转 PDF 入口', async () => {
  if (!existsSync(SHEETS_STYLES_XLSX)) {
    console.warn(`[test:e2e] 跳过 S4 用例：样本不存在（${SHEETS_STYLES_XLSX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s4-e2e-'));
  const stylesCopy = join(workDir, 'styles-s4.xlsx');
  copyFileSync(SHEETS_STYLES_XLSX, stylesCopy);
  const expectedPdf = join(workDir, 'styles-s4_转PDF.pdf');

  const { app, cleanup } = await launchIsolated([stylesCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 25_000 });

    // 1. Ctrl+P 唤起表格打印设置弹窗，取消后正常关闭
    await win.keyboard.press('Control+p');
    await expect(win.getByTestId('dialog-sheet-print')).toBeVisible({ timeout: 10_000 });
    await win.getByTestId('dialog-sheet-print').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('dialog-sheet-print')).toHaveCount(0);

    // 2. 点击「导出 PDF」→ 自动填充同目录派生路径（绝不覆盖源 .xlsx）→ 一键导出矢量 PDF
    await win.getByTestId('sheets-btn-export-pdf').click();
    await expect(win.getByTestId('dialog-sheet-export-pdf')).toBeVisible();
    await expect(win.getByTestId('input-sheet-pdf-output')).toHaveValue(expectedPdf);
    await win.getByTestId('input-repeat-header-rows').fill('2');
    await win.getByTestId('btn-confirm-sheet-export-pdf').click();

    await expect(win.getByTestId('sheet-pdf-result-box')).toContainText('已导出矢量 PDF', { timeout: 25_000 });
    expect(existsSync(expectedPdf)).toBe(true);
    const pdfBuf = readFileSync(expectedPdf);
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(5_000);

    // 3. 点击「在开卷办公中打开」→ 同窗口内红标 PDF 标签直接打开，PDFium 渲染 1 页且 Ctrl+F 可搜中文与金额
    await win.getByTestId('btn-open-exported-pdf').click();
    await expect(win.getByTestId('status-page')).toContainText('共 1 页', { timeout: 20_000 });
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(1);
    await expect(win.locator('[data-kind="pdf"]')).toHaveCount(1);

    await win.keyboard.press('Control+f');
    await win.getByLabel('查找文字').fill('基础平台研发部');
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('查找文字').fill('12,580.50');
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('关闭搜索').click();

    // 4. 切回首页，验证最近文件「全部 / PDF / 表格」筛选与「表格转 PDF」快捷入口
    await win.getByTestId('tab-home').click();
    await expect(win.getByTestId('btn-open-sheet-to-pdf')).toBeVisible();
    const recentList = win.getByTestId('recent-list');
    await expect(recentList).toContainText('styles-s4.xlsx');
    await expect(recentList).toContainText('styles-s4_转PDF.pdf');

    await win.getByTestId('recent-filter-pdf').click();
    await expect(recentList).toContainText('styles-s4_转PDF.pdf');
    await expect(recentList).not.toContainText('styles-s4.xlsx');

    await win.getByTestId('recent-filter-sheets').click();
    await expect(recentList).toContainText('styles-s4.xlsx');
    await expect(recentList).not.toContainText('styles-s4_转PDF.pdf');

    await win.getByTestId('recent-filter-all').click();
    await expect(recentList).toContainText('styles-s4.xlsx');
    await expect(recentList).toContainText('styles-s4_转PDF.pdf');
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('S5 收官验收：PDF 与表格同开切换、Univer 公式实时计算回写缓存值持久化及第三方许可核对', async () => {
  if (!existsSync(CONTRACT_PDF) || !existsSync(SHEETS_FORMULAS_XLSX)) {
    console.warn(`[test:e2e] 跳过 S5 用例：样本不存在（${SHEETS_FORMULAS_XLSX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-s5-e2e-'));
  const formulasCopy = join(workDir, 'formulas-s5.xlsx');
  copyFileSync(SHEETS_FORMULAS_XLSX, formulasCopy);

  // 同时以 PDF + 多表公式 .xlsx 混合启动，验证红/绿双标签共存与无缝切换
  const { app, cleanup } = await launchIsolated([CONTRACT_PDF, formulasCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.locator('[data-kind="pdf"]')).toHaveCount(1, { timeout: 25_000 });
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(1, { timeout: 25_000 });

    // 切到表格标签，等待 Univer 实时算完跨表公式并保存落盘
    await win.locator('[data-kind="sheets"]').first().click();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 20_000 });
    // 等待公式引擎异步完成首次重算
    await win.waitForTimeout(1500);
    await win.getByTestId('sheets-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });

    // 重读落盘后的 .xlsx，确认 Univer 算出的缓存结果与公式串均真实持久化（原样本由 openpyxl 生成不含缓存值）
    const saved = await xlsxBytesToUniver(new Uint8Array(readFileSync(formulasCopy)), 's5-chk', 'formulas-s5.xlsx');
    const sumSheet = Object.values(saved.sheets).find((s) => s.name === '汇总');
    expect(sumSheet).toBeDefined();
    expect(sumSheet?.cellData[1]?.[1]?.f).toContain('SUM');
    expect(Number(sumSheet?.cellData[1]?.[1]?.v)).toBeCloseTo(19992.5, 2);
    expect(Number(sumSheet?.cellData[3]?.[1]?.v)).toBeCloseTo(7831.5, 2);
    expect(sumSheet?.cellData[6]?.[1]?.v).toBe('运营');
    expect(sumSheet?.cellData[7]?.[1]?.v).toBe('安全兜底');
    expect(Number(sumSheet?.cellData[9]?.[1]?.v)).toBe(4);

    // 切回 PDF 标签，验证 PDFium 状态完整保留无重载崩溃
    await win.locator('[data-kind="pdf"]').first().click();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 15_000 });

    // 打开关于弹窗核对第三方许可声明包含 Univer 与 @office-kit/xlsx
    await win.getByRole('button', { name: '关于与更新' }).click();
    await expect(win.getByRole('dialog', { name: '关于开卷办公' })).toBeVisible();
    await win.getByRole('button', { name: '查看第三方许可声明（THIRD_PARTY_NOTICES）' }).click();
    await expect(win.getByRole('dialog')).toContainText('Univer', { timeout: 10_000 });
    await expect(win.getByRole('dialog')).toContainText('@office-kit/xlsx');
    await win.getByRole('button', { name: '关闭关于弹窗' }).click();
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('W1 三模块外壳：PDF/表格/文字同窗混开、审阅修订防误覆盖保护、Tiptap 编辑原子保存与首页文字筛选', async () => {
  if (
    !existsSync(CONTRACT_PDF) ||
    !existsSync(SHEETS_STYLES_XLSX) ||
    !existsSync(WORD_STYLES_DOCX) ||
    !existsSync(WORD_TRACK_CHANGES_DOCX)
  ) {
    console.warn(`[test:e2e] 跳过 W1 文字模块用例：样本不存在（${WORD_STYLES_DOCX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-w1-e2e-'));
  const tcCopy = join(workDir, 'track-w1.docx');
  const stylesWordCopy = join(workDir, 'styles-w1.docx');
  copyFileSync(WORD_TRACK_CHANGES_DOCX, tcCopy);
  copyFileSync(WORD_STYLES_DOCX, stylesWordCopy);

  // 1. 打开含审阅修订的 .docx → 蓝标标签 + 顶部提醒条 + 点击保存拦截防误覆盖弹窗
  const runGuard = await launchIsolated([tcCopy]);
  try {
    const win = await runGuard.app.firstWindow();
    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 25_000 });
    await expect(win.locator('[data-kind="word"]')).toHaveCount(1);
    await expect(win.getByTestId('word-unsupported-banner')).toContainText('审阅修订');

    await win.getByTestId('word-btn-save').click();
    await expect(win.getByTestId('dialog-word-unsupported')).toContainText('审阅修订');
    await win.getByTestId('dialog-word-unsupported').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('dialog-word-unsupported')).toHaveCount(0);

    // 点击标签栏「文+」新建空白文档，不带脏点
    await win.getByTestId('tab-new-word').click();
    await expect(win.locator('[data-kind="word"]')).toHaveCount(2);
    await expect(win.locator('[data-kind="word"]').nth(1)).toContainText('未命名文档 1.docx');
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);
  } finally {
    await runGuard.cleanup();
  }

  // 2. 同时混开 PDF + 表格 + 文字三大模块 → 编辑中文并保存回盘 → 重读 .docx 验证持久化 + 首页「文字」筛选
  const runMix = await launchIsolated([CONTRACT_PDF, SHEETS_STYLES_XLSX, stylesWordCopy]);
  try {
    const win = await runMix.app.firstWindow();
    await expect(win.locator('[data-kind="pdf"]')).toHaveCount(1, { timeout: 25_000 });
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(1, { timeout: 25_000 });
    await expect(win.locator('[data-kind="word"]')).toHaveCount(1, { timeout: 25_000 });

    await win.locator('[data-kind="word"]').first().click();
    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 15_000 });
    const prose = win.locator('[data-testid="word-workspace"] .kaijuan-word-prose');
    await expect(prose).toContainText('2026年度技术架构评审报告');
    await expect(prose.locator('table')).toHaveCount(1);
    await expect(prose.locator('img')).toHaveCount(1);

    // 在编辑器内输入中文并 Ctrl+S 原子保存
    await prose.click();
    await win.keyboard.insertText('开卷第三期实测文本');
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();
    await win.getByTestId('word-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 独立重读落盘后的 .docx，确认新增中文、原表格与内嵌图片均完好保留
    const reopened = docxBytesToAst(new Uint8Array(readFileSync(stylesWordCopy)));
    const dump = JSON.stringify(reopened);
    expect(dump).toContain('开卷第三期实测文本');
    expect(dump).toContain('¥128,500.00');
    expect(dump).toContain('"kind":"image"');

    // 回首页验证「文字」分类筛选与「新建空白文档」入口
    await win.getByTestId('tab-home').click();
    await expect(win.getByTestId('btn-new-word')).toBeVisible();
    await win.getByTestId('recent-filter-word').click();
    await expect(win.getByTestId('recent-list')).toContainText('styles-w1.docx');
    await expect(win.getByTestId('recent-list')).not.toContainText('contract.pdf');
  } finally {
    await runMix.cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('W2 文字崩溃恢复（.doc.gz）一键恢复、页眉页脚/首行缩进/中文字号编辑与保存清理', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-w2-e2e-'));
  const userDataDir = mkdtempSync(join(tmpdir(), 'kaijuan-w2-rec-ud-'));
  const recTargetDocx = join(workDir, 'recovered-w2.docx');
  const recDir = join(userDataDir, 'recovery');

  const ast = createBlankWordAst();
  const snap = writeWordRecoverySnapshot(
    recDir,
    {
      docId: 'word-crash-1',
      kind: 'word',
      originalPath: recTargetDocx,
      name: 'recovered-w2.docx',
      savedAt: Date.now(),
      structuralEdit: false,
      untitled: false,
      wordFormat: 'docx',
    },
    { html: '<p>崩溃前未保存公文正文</p>', ast },
  );

  const app = await electron.launch({
    args: ['out/main/index.cjs', `--user-data-dir=${userDataDir}`],
    env: { ...process.env, KAIJUAN_E2E: '1' },
  });
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('recovery-banner')).toBeVisible({ timeout: 15_000 });
    await expect(win.getByTestId('recovery-banner')).toContainText('recovered-w2.docx');
    await win.getByTestId('recovery-banner').getByRole('button', { name: '恢复' }).click();

    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 20_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toBeVisible();
    const prose = win.locator('[data-testid="word-workspace"] .kaijuan-word-prose');
    await expect(prose).toContainText('崩溃前未保存公文正文');

    // 编辑页眉页脚、开启首行缩进并选中文字号小四 (12pt)
    await win.getByTestId('word-header-input').fill('开卷 W2 页眉');
    await win.getByTestId('word-footer-input').fill('W2 机密页脚');
    await prose.click();
    await win.getByTestId('word-btn-indent').click();
    await win.getByTestId('word-select-fontsize').selectOption('12pt');

    await win.getByTestId('word-btn-save').click();
    await expect(win.getByTestId('toast-success')).toContainText('已保存', { timeout: 15_000 });
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);
    expect(existsSync(recTargetDocx)).toBe(true);
    expect(existsSync(snap.backupPath)).toBe(false);

    const reopened = docxBytesToAst(new Uint8Array(readFileSync(recTargetDocx)));
    expect(reopened.headerText).toBe('开卷 W2 页眉');
    expect(reopened.footerText).toBe('W2 机密页脚');
    expect(JSON.stringify(reopened)).toContain('崩溃前未保存公文正文');
    const p0 = reopened.blocks[0];
    expect(p0?.kind === 'paragraph' && p0.firstLineIndentPt).toBe(24);
  } finally {
    await app.close();
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('W3 文字高阶工具：标题大纲导航、Ctrl+H 全部替换与单次撤销、字数统计与导出 MD/TXT (GB18030)', async () => {
  if (!existsSync(WORD_STYLES_DOCX)) {
    console.warn(`[test:e2e] 跳过 W3 用例：样本不存在（${WORD_STYLES_DOCX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-w3-e2e-'));
  const docCopy = join(workDir, 'styles-w3.docx');
  copyFileSync(WORD_STYLES_DOCX, docCopy);
  const expectedMd = join(workDir, 'styles-w3_导出.md');
  const expectedTxt = join(workDir, 'styles-w3_导出.txt');

  const { app, cleanup } = await launchIsolated([docCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 25_000 });
    const prose = win.locator('[data-testid="word-workspace"] .kaijuan-word-prose');
    await expect(prose).toContainText('2026年度技术架构评审报告');

    // 1. 底部状态栏显示字数、中文字数与段落数
    const statusChars = win.getByTestId('word-status-chars');
    await expect(statusChars).toContainText('字符');
    await expect(statusChars).toContainText('中文字');
    await expect(statusChars).toContainText('段落');

    // 2. 标题大纲侧栏：展开、列出标题并点击跳转
    await win.getByTestId('word-btn-outline').click();
    const outlinePanel = win.getByTestId('word-outline-panel');
    await expect(outlinePanel).toBeVisible();
    await expect(outlinePanel.getByTestId('word-outline-item').first()).toContainText('2026年度技术架构评审报告');
    await outlinePanel.getByTestId('word-outline-item').first().click();

    // 3. Ctrl+H 唤起查找替换栏 → 查找「技术」→ 全部替换 → 单次 Ctrl+Z 完整撤销
    await win.keyboard.press('Control+h');
    await expect(win.getByTestId('word-find-bar')).toBeVisible();
    await expect(win.getByTestId('word-replace-input')).toBeVisible();

    await win.getByTestId('word-find-input').fill('技术');
    await expect(win.getByTestId('word-find-counter')).not.toHaveText('0 / 0');

    await win.getByTestId('word-replace-input').fill('工程替身');
    await win.getByTestId('word-btn-replace-all').click();
    await expect(prose).toContainText('2026年度工程替身架构评审报告');
    await expect(win.getByTestId('word-find-counter')).toHaveText('0 / 0');

    // Esc 关闭查找栏，聚焦正文后单次 Ctrl+Z 撤销全部替换并自动消除脏点
    await win.getByTestId('word-find-close').click();
    await expect(win.getByTestId('word-find-bar')).toHaveCount(0);
    await prose.locator('h1').first().click();
    await win.keyboard.press('Control+z');
    await expect(prose).toContainText('2026年度技术架构评审报告');
    await expect(prose).not.toContainText('工程替身');
    await expect(win.getByTestId('tab-dirty-dot')).toHaveCount(0);

    // 4. 导出 Markdown (.md) 与 GB18030 纯文本 (.txt)，绝不覆盖源 .docx
    await win.getByTestId('word-btn-export-text').click();
    await expect(win.getByTestId('dialog-export-word-text')).toBeVisible();
    await expect(win.getByTestId('input-word-export-output')).toHaveValue(expectedMd);
    await win.getByTestId('btn-confirm-export-word-text').click();
    await expect(win.getByTestId('toast-success')).toContainText('styles-w3_导出.md', { timeout: 15_000 });
    expect(existsSync(expectedMd)).toBe(true);
    const mdText = readFileSync(expectedMd, 'utf-8');
    expect(mdText).toContain('# 2026年度技术架构评审报告');

    await win.getByTestId('word-btn-export-text').click();
    await expect(win.getByTestId('dialog-export-word-text')).toBeVisible();
    await win.getByTestId('radio-export-txt').click();
    await expect(win.getByTestId('input-word-export-output')).toHaveValue(expectedTxt);
    await win.getByTestId('select-word-text-encoding').selectOption('gb18030');
    await win.getByTestId('btn-confirm-export-word-text').click();
    await expect(win.getByTestId('toast-success')).toContainText('styles-w3_导出.txt', { timeout: 15_000 });
    expect(existsSync(expectedTxt)).toBe(true);
    const decodedTxt = decodeTextSmart(new Uint8Array(readFileSync(expectedTxt)));
    expect(decodedTxt.encoding).toBe('gb18030');
    expect(decodedTxt.text).toContain('2026年度技术架构评审报告');
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('W4 文字打印设置、一键导出矢量 PDF 并在本应用打开检索中文、首页文字转 PDF 入口', async () => {
  if (!existsSync(WORD_STYLES_DOCX)) {
    console.warn(`[test:e2e] 跳过 W4 用例：样本不存在（${WORD_STYLES_DOCX}）`);
    test.skip();
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-w4-e2e-'));
  const docCopy = join(workDir, 'styles-w4.docx');
  copyFileSync(WORD_STYLES_DOCX, docCopy);
  const expectedPdf = join(workDir, 'styles-w4_转PDF.pdf');

  const { app, cleanup } = await launchIsolated([docCopy]);
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 25_000 });
    const prose = win.locator('[data-testid="word-workspace"] .kaijuan-word-prose');
    await expect(prose).toContainText('2026年度技术架构评审报告');

    // 1. Ctrl+P 唤起文字页面设置与打印弹窗，取消后正常关闭
    await win.keyboard.press('Control+p');
    await expect(win.getByTestId('dialog-word-print')).toBeVisible({ timeout: 10_000 });
    await win.getByTestId('dialog-word-print').getByRole('button', { name: '取消' }).click();
    await expect(win.getByTestId('dialog-word-print')).toHaveCount(0);

    // 2. 点击「导出 PDF」→ 自动派生同目录 _转PDF.pdf（绝不覆盖源 .docx）→ 导出矢量 PDF
    await win.getByTestId('word-btn-export-pdf').click();
    await expect(win.getByTestId('dialog-word-export-pdf')).toBeVisible();
    await expect(win.getByTestId('input-word-pdf-output')).toHaveValue(expectedPdf);
    await win.getByTestId('btn-confirm-word-export-pdf').click();

    await expect(win.getByTestId('word-pdf-result-box')).toContainText('已导出矢量 PDF', { timeout: 25_000 });
    expect(existsSync(expectedPdf)).toBe(true);
    const pdfBuf = readFileSync(expectedPdf);
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(5_000);

    // 3. 一键「在开卷办公中打开」→ 同窗口蓝标文字 + 红标 PDF 共存，PDFium 可 Ctrl+F 检索中文与表格金额
    await win.getByTestId('btn-open-exported-word-pdf').click();
    await expect(win.getByTestId('status-page')).toContainText('共 ', { timeout: 20_000 });
    await expect(win.locator('[data-kind="word"]')).toHaveCount(1);
    await expect(win.locator('[data-kind="pdf"]')).toHaveCount(1);

    await win.keyboard.press('Control+f');
    await win.getByLabel('查找文字').fill('2026年度技术架构评审报告');
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('查找文字').fill('128,500.00');
    await expect(win.getByTestId('search-counter')).not.toHaveText('0 / 0', { timeout: 15_000 });
    await win.getByLabel('关闭搜索').click();

    // 4. 切回首页，验证「文字转 PDF」快捷入口与最近文件分类筛选
    await win.getByTestId('tab-home').click();
    await expect(win.getByTestId('btn-open-word-to-pdf')).toBeVisible();
    const recentList = win.getByTestId('recent-list');
    await expect(recentList).toContainText('styles-w4.docx');
    await expect(recentList).toContainText('styles-w4_转PDF.pdf');

    await win.getByTestId('recent-filter-word').click();
    await expect(recentList).toContainText('styles-w4.docx');
    await expect(recentList).not.toContainText('styles-w4_转PDF.pdf');

    await win.getByTestId('recent-filter-pdf').click();
    await expect(recentList).toContainText('styles-w4_转PDF.pdf');
    await expect(recentList).not.toContainText('styles-w4.docx');
  } finally {
    await cleanup();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('W5 阶段三收官验收：PDF + 表格 + 100页长文档三模块同窗混开切换与第三方许可核对', async () => {
  if (!existsSync(CONTRACT_PDF) || !existsSync(SHEETS_STYLES_XLSX) || !existsSync(WORD_LONG_100P_DOCX)) {
    console.warn(`[test:e2e] 跳过 W5 用例：样本不存在（${WORD_LONG_100P_DOCX}）`);
    test.skip();
    return;
  }

  const { app, cleanup } = await launchIsolated([CONTRACT_PDF, SHEETS_STYLES_XLSX, WORD_LONG_100P_DOCX]);
  try {
    const win = await app.firstWindow();
    await expect(win.locator('[data-kind="pdf"]')).toHaveCount(1, { timeout: 25_000 });
    await expect(win.locator('[data-kind="sheets"]')).toHaveCount(1, { timeout: 25_000 });
    await expect(win.locator('[data-kind="word"]')).toHaveCount(1, { timeout: 25_000 });

    // 1. 切到 100 页长文字文档标签，验证 6 万字 + 20 张表格顺畅渲染与大纲列表
    await win.locator('[data-kind="word"]').first().click();
    await expect(win.getByTestId('word-workspace')).toBeVisible({ timeout: 20_000 });
    const statusText = await win.getByTestId('word-status-chars').innerText();
    expect(statusText).toContain('中文字');
    expect(statusText).toContain('段落');
    await win.getByTestId('word-btn-outline').click();
    const outlineItems = win.getByTestId('word-outline-panel').getByTestId('word-outline-item');
    await expect(outlineItems.first()).toBeVisible({ timeout: 10_000 });
    expect(await outlineItems.count()).toBeGreaterThanOrEqual(5);

    // 2. 无缝切换到绿标表格与红标 PDF，验证三模块共享窗口无重载崩溃
    await win.locator('[data-kind="sheets"]').first().click();
    await expect(win.getByTestId('sheets-workspace')).toBeVisible({ timeout: 20_000 });

    await win.locator('[data-kind="pdf"]').first().click();
    await expect(win.getByTestId('status-page')).toContainText('共 3 页', { timeout: 15_000 });

    // 3. 核对关于弹窗与第三方许可声明收录 Tiptap / docx / Univer / @office-kit/xlsx
    await win.getByRole('button', { name: '关于与更新' }).click();
    await expect(win.getByRole('dialog', { name: '关于开卷办公' })).toBeVisible();
    await win.getByRole('button', { name: '查看第三方许可声明（THIRD_PARTY_NOTICES）' }).click();
    await expect(win.getByRole('dialog')).toContainText('@tiptap/core', { timeout: 10_000 });
    await expect(win.getByRole('dialog')).toContainText('docx');
    await expect(win.getByRole('dialog')).toContainText('Univer');
    await expect(win.getByRole('dialog')).toContainText('@office-kit/xlsx');
    await win.getByRole('button', { name: '关闭关于弹窗' }).click();
  } finally {
    await cleanup();
  }
});
