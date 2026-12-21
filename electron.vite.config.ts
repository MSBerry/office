// 三段构建配置。主进程侧要出两个文件：index.cjs（主进程）和 jobs.cjs（任务进程入口）。
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    // @office-kit/xlsx（纯 ESM）与 docx（含多份冗余 UMD/IIFE/ESM 产物共 23MB）由构建器按需 tree-shake 打入 jobs.cjs
    plugins: [externalizeDepsPlugin({ exclude: ['@office-kit/xlsx', 'docx'] })],
    build: {
      // ⚠️ 必须是对象形式 + 显式 cjs。改成 build.rollupOptions.input 的话 vite 8 仍按 lib 模式处理，
      // 会报 Option "build.lib.name" is required when output formats include "umd" or "iife"。
      lib: {
        entry: {
          index: resolve('src/main/index.ts'),
          jobs: resolve('src/jobs/index.ts'),
        },
        formats: ['cjs'],
      },
      // ⚠️ 本仓库 package.json 有 "type": "module"，产物必须是 .cjs，
      // 否则主进程启动就报 require is not defined in ES module scope。
      rollupOptions: { output: { entryFileNames: '[name].cjs' } },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      // 沙箱化的 preload 只能是 CJS，同样要 .cjs 后缀
      lib: {
        entry: resolve('src/preload/index.ts'),
        formats: ['cjs'],
      },
      rollupOptions: { output: { entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
