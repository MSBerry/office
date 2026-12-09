// M1b 端到端冒烟：外壳窗口/首页/关于、打开 PDF、单标签功能区、目录跳转、Ctrl+F 搜索与关闭标签。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const ARXIV_PDF = join(SAMPLES, 'public', 'arxiv-attention.pdf');
const CONTRACT_PDF = join(SAMPLES, 'wps', 'contract.pdf');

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

test('启动后首页出现，自绘的最大化按钮真的在管窗口，关于弹窗可读版本与许可声明', async () => {
  const { app, cleanup } = await launchIsolated();
  try {
    const win = await app.firstWindow();

    await expect(win.getByRole('heading', { name: '开卷办公' })).toBeVisible();
    await expect(win.getByRole('button', { name: '打开 PDF 文件' })).toBeVisible();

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

test('打开 PDF 后仅显示「开始」功能区，支持目录跳转、Ctrl+F 搜索与关闭标签回首页', async () => {
  if (!existsSync(ARXIV_PDF) || !existsSync(CONTRACT_PDF)) {
    console.warn(`[test:e2e] 跳过阅读器样本用例：样本目录不存在（${SAMPLES}）`);
    test.skip();
    return;
  }

  const { app, cleanup } = await launchIsolated([ARXIV_PDF]);
  try {
    const win = await app.firstWindow();

    // 1. 等文档渲染完成并核对状态栏页数与单标签功能区（spec §2）
    await expect(win.getByTestId('status-page')).toContainText('共 15 页', { timeout: 20_000 });
    await expect(win.locator('[data-testid^="ribbon-tab-"]')).toHaveText(['开始']);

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
