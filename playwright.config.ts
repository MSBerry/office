import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: false,
  // 单实例锁会把第二个实例顶掉，所以只能一个 worker
  workers: 1,
  reporter: 'list',
});
