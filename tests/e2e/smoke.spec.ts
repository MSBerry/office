// 冒烟只回答一个问题：这个包装起来之后，窗口出得来、自绘的窗口按钮真的在管窗口。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

async function launchIsolated() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'kaijuan-e2e-'));
  const app = await electron.launch({
    args: ['out/main/index.cjs', `--user-data-dir=${userDataDir}`],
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

test('启动后窗口出现，自绘的最大化按钮真的在管窗口', async () => {
  const { app, cleanup } = await launchIsolated();
  try {
    const win = await app.firstWindow();

    await expect(win.getByRole('heading', { name: '开卷办公 · M1a 骨架' })).toBeVisible();

    const isMaximized = (): Promise<boolean> =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized() ?? false);

    expect(await isMaximized()).toBe(false);
    await win.getByRole('button', { name: '最大化' }).click();
    await expect.poll(isMaximized, { timeout: 10_000 }).toBe(true);
    await win.getByRole('button', { name: '还原' }).click();
    await expect.poll(isMaximized, { timeout: 10_000 }).toBe(false);
  } finally {
    await cleanup();
  }
});

test('版本号读得出来', async () => {
  const { app, cleanup } = await launchIsolated();
  try {
    const win = await app.firstWindow();
    const version = await app.evaluate(({ app: electronApp }) => electronApp.getVersion());
    await expect(win.getByText(version, { exact: false })).toBeVisible();
  } finally {
    await cleanup();
  }
});
