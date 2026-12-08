# M1a 工程骨架与发布链路 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做出一个能装、能启动、能自己更新的 Electron 空壳：无边框窗口、单实例、`.pdf` 文件关联、两个自定义协议与文件授权白名单、真实 `utilityProcess` 里跑通 PDFium wasm、NSIS 安装包、许可证闸门，并在 GitHub Releases 上真实完成一次 `alpha.1 → alpha.2` 跳版。**结束时它还打不开 PDF，这是故意的。**

**Architecture:** 三进程（主 / 界面 / 任务）+ 渲染进程里的 Web Worker。界面进程开 sandbox、不碰磁盘；PDF 字节不走 IPC，走主进程注册的 `kaijuan-file://<token>` 流式协议，token 由 `file:authorize` 发放。主进程侧用 electron-vite 的 `build.lib.entry` 对象形式一次产出 `out/main/index.js` 和 `out/main/jobs.js`，后者是任务进程入口。

**Tech Stack:** Electron 45.6.1、electron-vite 6.0.0（需 `@swc/core` peer）、Vite 8.4.1、React 19.3.1、TypeScript 7.0.2、Tailwind CSS 4.3.5、radix-ui 1.8.4、zustand 5.1.0、electron-builder 26.18.0、electron-updater 6.8.11、Playwright 1.65.2、Vitest 5.1.2（已有）、@embedpdf/engine 3.6.0（已有）。

**Spec：** `docs/pdf/plans/2026-12-08-m1-shell-reader-design.md`（下文简称「spec」）。
**上游设计：** `docs/pdf/plans/2026-12-07-pdf-tool-phase1-design.md`（下文简称「设计」）。

---

## 开工前要知道的事（2026-12-08 实测，别绕回去重新试）

1. **electron-vite 6.0.0 的公开导出**是 `defineConfig`、`externalizeDepsPlugin`、`bytecodePlugin`、`swcPlugin`。
   它新增了 `@swc/core`（^1.0.0，Apache-2.0）peer 依赖，必须装；`engines.node` 要 `^20.19 || >=22.12`（本机 24.14 可以）。
2. **构建时 electron-vite 会 `require.resolve('electron/package.json')`** 来决定构建目标。electron 没装就报
   `Cannot find module 'electron/package.json'`，和配置写法无关。
3. **主进程侧要出两个文件**（`index.js` 给主进程、`jobs.js` 给任务进程）就用 `build.lib.entry` 的**对象形式**
   并显式 `formats: ['cjs']`。实测产出 `out/main/index.js` + `out/main/jobs.js`。
   ⚠️ 别改成 `build.rollupOptions.input`：vite 8 仍按 lib 模式处理，会报
   `Option "build.lib.name" is required when output formats include "umd" or "iife"`。
4. **`npm ls --json` 不带 `--long` 没有 license 字段**（实测本仓库 103 个生产依赖，0 个有 license）。
   带 `--long` 也只有 57 个有——缺的 46 个是没装的跨平台可选包（`@embedpdf/engine-runtime-darwin-*` 等），
   它们 `version: None`、没有 `path`。所以闸门要**按节点的 `path` 去读那个包自己的 `package.json`**，
   没有 `path` 的记为「未安装、不进安装包」。
5. **`@img/sharp-win32-x64@0.35.6` 的许可证是 `Apache-2.0 AND LGPL-3.0-or-later`**，
   `@img/sharp-wasm32@0.35.6` 是 `Apache-2.0 AND LGPL-3.0-or-later AND MIT`。`AND` 表示义务叠加。
   闸门会把它们判成 `review`，Task 15 里要在白名单中记明理由与义务。这是真实情况，不是测试数据。
6. **`protocol.registerSchemesAsPrivileged` 必须在 app `ready` 之前、且只能调一次。**
   流式返回文件用 `net.fetch(pathToFileURL(abs).toString())`。授权判断用 `request.initiatorOrigin`
   ——Electron 文档明确说它不受页面控制，`referrer` 受。
7. **渲染进程 CSP 必须含 `wasm-unsafe-eval`**，否则 PDFium wasm 编译不过。
8. **EmbedPDF 3.6.0 的 win32-x64 原生运行时启动就失败**（`the last-resort font did not register`），
   所有 `localEngine()` 一律显式 `runtime: { prefer: 'wasm' }`（M0 报告「环境问题」第 1 条）。
9. Node 直接跑 `.ts` 时**相对导入必须带 `.ts` 后缀**，且不能用 enum / namespace / 参数属性。
   M0 已经是这个约定，`tools/` 下的脚本沿用。
10. 本机 git 配了代理 `127.0.0.1:7897`，经常不在线；推送用
    `git -c http.proxy= -c https.proxy= push`。
11. **M0 的 `package.json` 里有 `"type": "module"`，所以主进程和 preload 的产物必须用 `.cjs` 后缀。**
    不改的话 Node 会把 `out/main/index.js` 当 ESM 解析，主进程启动就报 `require is not defined in ES module scope`。
    做法：`build.rollupOptions.output.entryFileNames: '[name].cjs'`，`package.json` 的 `main` 指向
    `./out/main/index.cjs`，`webPreferences.preload` 指向 `index.cjs`，`utilityProcess.fork` 指向 `jobs.cjs`。
    2026-12-08 实测这套组合下 Electron 45 能正常加载，`__dirname` 和 `require` 都可用。
    ⚠️ 别改成把 `"type": "module"` 删掉：M0 的 `spike/m0/*.ts` 和 `tools/samples/*.py` 之外的脚本
    全靠它才能用 `import` 和 `import.meta.dirname`。
12. **沙箱化的 preload 只能是 CJS**（Electron 的硬要求），所以 preload 也走 `.cjs`，不要试着改成 ESM。

## 约定

- 仓库：`f:\workSpace\kaijuan-office`，命令都在仓库根目录、PowerShell 里执行。
- 分支：开工时建本地分支 `m1a-scaffold`，**不推分支**；收尾时合进 main、推 main、删本地分支。
- 样本目录：环境变量 `KAIJUAN_SAMPLES`，默认 `F:/tmp/kaijuan-samples`（M0 已建好）。
- 构建产物：`out/`（已在 `.gitignore`）；安装包：`release/`（本计划加进 `.gitignore`）。
- 测试名用中文，写口径不写方法名；每条用例上方一行注释说明它钉的是哪个反例（沿用 M0）。
- **源码里所有相对导入都带扩展名**（`./geometry.ts`、`./TitleBar.tsx`），和 M0 一致。

## 文件结构

```
electron.vite.config.ts            三段构建配置；主进程侧两个入口
electron-builder.yml               NSIS / 文件关联 / 发布 / extraResources
playwright.config.ts
tsconfig.node.json                 main + preload + jobs + shared + tools + tests
tsconfig.web.json                  renderer + shared
dev-app-update.yml                 开发模式下 updater 的源（只为本机演练）

src/shared/
  ipc.ts                           通道名常量 + 全部请求/响应类型
  jobs.ts                          任务协议类型

src/main/
  index.ts                         生命周期、单实例、--smoke-job、装配
  argv.ts                          从命令行挑出要打开的 PDF（纯逻辑）
  geometry.ts                      窗口位置决策（纯逻辑）
  store.ts                         userData 下的 JSON 持久化（先写临时文件再改名）
  recent.ts                        最近文件列表（纯逻辑）
  authorized-files.ts              文件授权白名单与 token（纯逻辑）
  logger.ts                        日志与轮转
  protocol.ts                      app:// 与 kaijuan-file:// 的 handler、CSP
  window.ts                        BrowserWindow 创建与几何记忆
  updater.ts                       electron-updater 封装
  jobs.ts                          utilityProcess 调度
  ipc.ts                           注册全部 handler，一处看全

src/preload/
  index.ts                         contextBridge 白名单
  index.d.ts                       window.kaijuan 的类型

src/renderer/
  index.html                       必须在这里：electron-vite 默认的渲染进程入口
  src/main.tsx                     挂载 React
  src/styles.css                   Tailwind 入口
  src/env.d.ts
  src/shell/App.tsx                外壳根组件（M1b 在这里长出标签栏、功能区、状态栏）
  src/shell/TitleBar.tsx           无边框窗口的标题栏与窗口按钮
  src/shell/ErrorBoundary.tsx      界面崩溃兜底（设计 §8：不吞，提示日志位置）

src/jobs/
  index.ts                         任务进程入口（M1a 只有 smoke）

tools/licenses/
  classify.ts                      SPDX 表达式分类（纯逻辑）
  audit.ts                         依赖清单 + 白名单 → 报告（纯逻辑）
  check.ts                         跑 npm ls、读各包 package.json、打印报告（入口）
  notices.ts                       生成 THIRD_PARTY_NOTICES
  allowlist.json                   人工确认过的非宽松许可证
  supplement.md                    手工补充的许可声明

tests/e2e/smoke.spec.ts            Playwright 冒烟
```

单测与被测代码同目录（`src/main/geometry.test.ts` 等），沿用 Vitest 默认匹配，不加 vitest 配置。

---

### Task 1: 分支与依赖

**Files:**
- Modify: `package.json`
- Modify: `.gitignore`

- [ ] **Step 1: 建本地分支**

```powershell
git -C f:\workSpace\kaijuan-office checkout -b m1a-scaffold
```

- [ ] **Step 2: 装依赖，版本全部钉死**

```powershell
Set-Location f:\workSpace\kaijuan-office
npm i --no-audit --no-fund --save-exact zustand@5.1.0
npm i --no-audit --no-fund --save-exact --save-dev electron@45.6.1 electron-vite@6.0.0 electron-builder@26.18.0 @swc/core@1.16.30 vite@8.4.1 @vitejs/plugin-react@6.3.1 react@19.3.1 react-dom@19.3.1 @types/react@19.3.1 @types/react-dom@19.3.1 typescript@7.0.2 tailwindcss@4.3.5 @tailwindcss/vite@4.3.5 radix-ui@1.8.4 @playwright/test@1.65.2 @types/node@24.10.1
npm i --no-audit --no-fund --save-exact electron-updater@6.8.11
```

说明：

- `react` / `react-dom` 放 **devDependencies**：它们被 Vite 打进渲染进程产物，不需要进安装包的 `node_modules`。
  `zustand` 同理本可以放 dev，但它只有一个小运行时且会被打包，放 dependencies 更不容易出错——**按上面的命令，zustand 进 dependencies，react 进 devDependencies**。
- `electron-updater` 必须在 **dependencies**：它在主进程里 `require`，被 `externalizeDepsPlugin` 外部化，要随安装包分发。
- `@embedpdf/engine`、`sharp` 等 M0 的依赖不动。

- [ ] **Step 3: 确认版本都钉住了**

```powershell
node -e "const p=require('./package.json');const bad=[...Object.entries({...p.dependencies,...p.devDependencies})].filter(([,v])=>/[\^~]/.test(v));console.log(bad.length?'未钉死: '+JSON.stringify(bad):'全部钉死')"
```

预期输出 `全部钉死`。有输出不符就手工把 `package.json` 里带 `^` 的那几行改成精确版本，再 `npm i`。

- [ ] **Step 4: `.gitignore` 加 `release/`**

```gitignore
node_modules/
out/
release/
.superpowers/
__pycache__/
.pytest_cache/
*.log
```

- [ ] **Step 5: 提交**

```powershell
git add package.json package-lock.json .gitignore
git commit -m "chore(m1a): 钉死 M1a 的依赖（electron 45 / electron-vite 6 / react 19 / tailwind 4 / ts 7）"
```

---

### Task 2: tsconfig 与 typecheck

**Files:**
- Create: `tsconfig.node.json`
- Create: `tsconfig.web.json`
- Modify: `package.json`

- [ ] **Step 1: 写 `tsconfig.node.json`**

主进程、preload、任务进程、共享类型、工具脚本、E2E 都归它。

```json
{
  "include": [
    "electron.vite.config.ts",
    "playwright.config.ts",
    "src/main/**/*",
    "src/preload/**/*",
    "src/jobs/**/*",
    "src/shared/**/*",
    "tools/**/*",
    "tests/**/*"
  ],
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "types": ["node", "electron", "electron-vite/node"]
  }
}
```

`types` 里的 `"electron"` 是必须的：`src/jobs/index.ts` 用 `process.parentPort`，
那是 Electron 对 `NodeJS.Process` 的全局增补，而那个文件本身不 import electron，
不显式列出来就找不到类型。

- [ ] **Step 2: 写 `tsconfig.web.json`**

```json
{
  "include": ["src/renderer/**/*", "src/shared/**/*", "src/preload/index.d.ts"],
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "allowImportingTsExtensions": true,
    "noEmit": true,
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "skipLibCheck": true,
    "types": ["vite/client"],
    "baseUrl": ".",
    "paths": {
      "@renderer/*": ["src/renderer/src/*"],
      "@shared/*": ["src/shared/*"]
    }
  }
}
```

`paths` 必须和 `electron.vite.config.ts` 里 `renderer.resolve.alias` 的两条一一对应，
否则 Vite 能打包、`tsc` 报找不到模块。

**故意不写根 `tsconfig.json`**：项目引用（`references`）要求被引用的项目开 `composite`，而 `composite`
和 `noEmit` 冲突，绕过去要在命令行加 `--composite false`，白添一层别扭。两份配置各自独立，
编辑器按 `include` 命中哪份就用哪份。

- [ ] **Step 3: `package.json` 里加 scripts**

在现有 `scripts` 中加入（保留 M0 的 `samples` / `test:py` / `m0:*` 不动）：

```json
    "dev": "electron-vite dev",
    "typecheck": "tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json"
```

- [ ] **Step 4: 跑 typecheck，确认它能跑起来**

运行：`npm run typecheck`
预期：因为还没有任何源文件，两份配置都报 `error TS18003: No inputs were found in config file`。
**这是预期的**，说明配置被读到了。下一个 Task 建出源文件后它就会变绿。

- [ ] **Step 5: 提交**

```powershell
git add tsconfig.node.json tsconfig.web.json package.json
git commit -m "chore(m1a): 两份独立 tsconfig（node 侧 / web 侧）与 typecheck 脚本"
```

---

### Task 3: electron-vite 工程骨架与空窗口

**Files:**
- Create: `electron.vite.config.ts`
- Create: `src/main/index.ts`
- Create: `src/preload/index.ts`
- Create: `src/renderer/index.html`
- Create: `src/renderer/src/main.tsx`
- Create: `src/renderer/src/App.tsx`
- Create: `src/renderer/src/styles.css`
- Create: `src/renderer/src/env.d.ts`
- Create: `src/jobs/index.ts`
- Modify: `package.json`

- [ ] **Step 1: 写 `electron.vite.config.ts`**

```ts
// 三段构建配置。主进程侧要出两个文件：index.js（主进程）和 jobs.js（任务进程入口）。
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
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
```

- [ ] **Step 2: 写 `src/main/index.ts`（这一步只要窗口起来）**

```ts
// 主进程入口。本 Task 只负责「窗口能起来」，单实例、协议、IPC 等在后面的 Task 里接进来。
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';

let win: BrowserWindow | undefined;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    backgroundColor: '#f3f4f6', // 先上底色，避免启动时白闪一下
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  if (process.env.ELECTRON_RENDERER_URL !== undefined) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

void app.whenReady().then(() => {
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});
```

- [ ] **Step 3: 写 `src/preload/index.ts`（占位，Task 5 填内容）**

```ts
// 渲染进程唯一能看到的桥。白名单在 Task 5 填满。
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('kaijuan', {});
```

- [ ] **Step 4: 写渲染进程的四个文件**

`src/renderer/index.html`：

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>开卷办公</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`src/renderer/src/styles.css`：

```css
@import "tailwindcss";
```

`src/renderer/src/main.tsx`：

```tsx
import { createRoot } from 'react-dom/client';
import { App } from './shell/App.tsx';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('找不到 #root：index.html 被改坏了');
createRoot(root).render(<App />);
```

`src/renderer/src/shell/App.tsx`（Task 14 会把它写全，这一步只要能渲染出字）：

```tsx
export function App(): React.JSX.Element {
  return <div className="p-6 text-sm text-zinc-700">开卷办公 · 骨架</div>;
}
```

`src/renderer/src/env.d.ts`：

```ts
/// <reference types="vite/client" />
```

- [ ] **Step 5: 写 `src/jobs/index.ts`（占位，Task 14 填内容）**

```ts
// 任务进程入口。跑在 Electron 的 utilityProcess 里，不是渲染进程，也不是普通 Node 进程。
// 真正的任务在 Task 14 接进来。
process.parentPort.on('message', () => {
  process.parentPort.postMessage({ ok: false, error: '还没有实现任何任务' });
});
```

- [ ] **Step 6: `package.json` 指向构建产物并补 scripts**

把顶层 `"main"` 字段加上（M0 的 package.json 没有这一项），注意是 **`.cjs`**：

```json
  "main": "./out/main/index.cjs",
```

scripts 里加（`build:app` 只跑 electron-vite，不出安装包；出安装包的 `build` 在 Task 18 定义）：

```json
    "build:app": "npm run typecheck && electron-vite build",
```

- [ ] **Step 7: 构建，确认两个主进程侧入口都产出了**

运行：`npm run build:app`
预期：`out/main/index.cjs`、`out/main/jobs.cjs`、`out/preload/index.cjs`、`out/renderer/index.html` 都存在。

```powershell
Get-ChildItem -Recurse out -File | Select-Object -ExpandProperty FullName
```

两种典型错法：

- **`out/main/jobs.cjs` 不存在** → `build.lib.entry` 写成了数组或字符串，回 Step 1 改成对象形式。
- **产物是 `.js` 不是 `.cjs`** → `rollupOptions.output.entryFileNames` 漏了。放着不管的话
  下一步 `npm run dev` 会直接报 `require is not defined in ES module scope`。

- [ ] **Step 8: 开发模式跑一次，确认窗口出来**

运行：`npm run dev`
预期：出现一个 1280×800 的窗口，里面显示「开卷办公 · 骨架」，字是 Tailwind 的 `text-sm text-zinc-700` 样式（小号灰字）。
确认后 Ctrl+C 关掉。

字是默认大号黑字说明 Tailwind 没生效：检查 `styles.css` 是否被 `main.tsx` 引入、
`@tailwindcss/vite` 是否在 `renderer.plugins` 里。

- [ ] **Step 9: 提交**

```powershell
git add electron.vite.config.ts package.json src/main/index.ts src/preload/index.ts src/jobs/index.ts src/renderer
git commit -m "feat(m1a): electron-vite 工程骨架（主进程侧双入口 + React 19 + Tailwind 4），空窗口能起来"
```

---

### Task 4: 窗口位置决策（纯逻辑）

**Files:**
- Create: `src/main/geometry.ts`
- Test: `src/main/geometry.test.ts`

- [ ] **Step 1: 写失败的测试 `src/main/geometry.test.ts`**

```ts
// 窗口几何记忆最常见的 bug：在副屏上关掉程序，拔掉副屏再开，窗口开到了看不见的坐标上。
import { describe, expect, it } from 'vitest';
import { DEFAULT_SIZE, MIN_SIZE, isVisibleOn, resolveBounds } from './geometry.ts';

const PRIMARY = { bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const SECOND = { bounds: { x: -1920, y: 0, width: 1920, height: 1080 } };

describe('窗口位置决策', () => {
  // 钉住正常路径：位置还在屏幕里就原样用
  it('保存的位置还在屏幕里就原样用', () => {
    const saved = { x: 100, y: 80, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual(saved);
  });

  // 钉住本 Task 要防的那个 bug：副屏拔掉后不能把窗口开到屏幕外
  it('副屏拔掉后回落到主屏居中', () => {
    const saved = { x: -1800, y: 100, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual({
      x: 320, y: 140, width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height,
    });
  });

  // 钉住副屏还在时不要多管闲事
  it('副屏还在就照旧用负坐标', () => {
    const saved = { x: -1800, y: 100, width: 1280, height: 800 };
    expect(resolveBounds(saved, [PRIMARY, SECOND], PRIMARY)).toEqual(saved);
  });

  // 钉住「只露出一条边」也算找不到：别用「有交集」当判据
  it('只露出几十像素也算找不到', () => {
    const saved = { x: 1900, y: 1060, width: 1280, height: 800 };
    expect(isVisibleOn(saved, [PRIMARY])).toBe(false);
  });

  // 钉住第一次启动（没有保存过）
  it('没有保存过就用主屏居中的默认尺寸', () => {
    expect(resolveBounds(undefined, [PRIMARY], PRIMARY)).toEqual({
      x: 320, y: 140, width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height,
    });
  });

  // 钉住被人手工改小的状态文件不会让窗口小到没法用
  it('保存的尺寸比最小尺寸还小就撑到最小', () => {
    const saved = { x: 10, y: 10, width: 200, height: 100 };
    expect(resolveBounds(saved, [PRIMARY], PRIMARY)).toEqual({
      x: 10, y: 10, width: MIN_SIZE.width, height: MIN_SIZE.height,
    });
  });

  // 钉住屏幕比默认尺寸还小时不要开出一个超出屏幕的窗口
  it('屏幕比默认尺寸小就按屏幕来', () => {
    const small = { bounds: { x: 0, y: 0, width: 1024, height: 768 } };
    expect(resolveBounds(undefined, [small], small)).toEqual({ x: 0, y: 0, width: 1024, height: 768 });
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/geometry.test.ts`
预期：报错，找不到 `./geometry.ts`。

- [ ] **Step 3: 写 `src/main/geometry.ts`**

```ts
// 决定这次开窗用什么位置。只做纯计算，不碰 electron，方便单测。
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayLike {
  bounds: Bounds;
}

export const DEFAULT_SIZE = { width: 1280, height: 800 } as const;
export const MIN_SIZE = { width: 960, height: 600 } as const;

/** 至少要露出这么多像素才算用户找得到这个窗口。 */
const VISIBLE_MARGIN = 80;

/** 保存的位置是否还落在某块屏幕上。用「重叠面积够大」判，不能用「有交集」。 */
export function isVisibleOn(saved: Bounds, displays: readonly DisplayLike[]): boolean {
  return displays.some(({ bounds: b }) => {
    const overlapX = Math.min(saved.x + saved.width, b.x + b.width) - Math.max(saved.x, b.x);
    const overlapY = Math.min(saved.y + saved.height, b.y + b.height) - Math.max(saved.y, b.y);
    return overlapX >= VISIBLE_MARGIN && overlapY >= VISIBLE_MARGIN;
  });
}

export function resolveBounds(
  saved: Bounds | undefined,
  displays: readonly DisplayLike[],
  primary: DisplayLike,
): Bounds {
  if (saved !== undefined && isVisibleOn(saved, displays)) {
    return {
      x: saved.x,
      y: saved.y,
      width: Math.max(saved.width, MIN_SIZE.width),
      height: Math.max(saved.height, MIN_SIZE.height),
    };
  }
  const p = primary.bounds;
  const width = Math.min(DEFAULT_SIZE.width, p.width);
  const height = Math.min(DEFAULT_SIZE.height, p.height);
  return {
    x: Math.round(p.x + (p.width - width) / 2),
    y: Math.round(p.y + (p.height - height) / 2),
    width,
    height,
  };
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/geometry.test.ts`
预期：7 passed。

- [ ] **Step 5: 提交**

```powershell
git add src/main/geometry.ts src/main/geometry.test.ts
git commit -m "feat(m1a): 窗口位置决策（副屏拔掉后回落主屏居中，尺寸不小于最小值）"
```

---

### Task 5: 命令行参数里的 PDF 路径（纯逻辑）

**Files:**
- Create: `src/main/argv.ts`
- Test: `src/main/argv.test.ts`

- [ ] **Step 1: 写失败的测试 `src/main/argv.test.ts`**

```ts
// 双击 .pdf 时 Windows 把路径塞在命令行里。开发模式下 argv 里还夹着脚本路径和各种开关，
// 挑错了就会去打开一个不存在的「文件」。
import { describe, expect, it } from 'vitest';
import { pdfPathFromArgv } from './argv.ts';

describe('从命令行挑出要打开的 PDF', () => {
  // 钉住打包后的形态：argv[0] 是 exe，argv[1] 就是文件
  it('打包后双击文件', () => {
    expect(pdfPathFromArgv(['C:\\App\\kaijuan-office.exe', 'C:\\a\\合同.pdf'])).toBe('C:\\a\\合同.pdf');
  });

  // 钉住开发模式：argv[1] 是 out/main/index.js，不能当成要打开的文件
  it('开发模式下跳过脚本路径', () => {
    expect(pdfPathFromArgv(['electron.exe', 'out/main/index.js', 'C:\\a\\b.pdf'])).toBe('C:\\a\\b.pdf');
  });

  // 钉住开关不会被当成文件
  it('只有开关时返回 undefined', () => {
    expect(pdfPathFromArgv(['electron.exe', '--smoke-job', '--no-sandbox'])).toBeUndefined();
  });

  // 钉住大小写：Windows 上 .PDF 和 .pdf 是同一回事
  it('扩展名大小写都认', () => {
    expect(pdfPathFromArgv(['app.exe', 'D:\\x\\Y.PDF'])).toBe('D:\\x\\Y.PDF');
  });

  // 钉住非 PDF 不认：别把拖进来的 docx 当 PDF 打开
  it('非 PDF 不认', () => {
    expect(pdfPathFromArgv(['app.exe', 'D:\\x\\y.docx'])).toBeUndefined();
  });

  // 钉住只认第一个：一次双击只打开一个文件
  it('多个 PDF 只取第一个', () => {
    expect(pdfPathFromArgv(['app.exe', 'a.pdf', 'b.pdf'])).toBe('a.pdf');
  });

  // 钉住空参数不炸
  it('只有 exe 时返回 undefined', () => {
    expect(pdfPathFromArgv(['app.exe'])).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/argv.test.ts`
预期：报错，找不到 `./argv.ts`。

- [ ] **Step 3: 写 `src/main/argv.ts`**

```ts
/**
 * 从命令行参数里挑出要打开的 PDF。
 * argv[0] 永远是可执行文件，跳过；开发模式下 argv[1] 是 out/main/index.js，
 * 靠「必须以 .pdf 结尾」把它排除掉。
 */
export function pdfPathFromArgv(argv: readonly string[]): string | undefined {
  return argv.slice(1).find((arg) => !arg.startsWith('-') && /\.pdf$/i.test(arg));
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/argv.test.ts`
预期：7 passed。

- [ ] **Step 5: 提交**

```powershell
git add src/main/argv.ts src/main/argv.test.ts
git commit -m "feat(m1a): 从命令行参数里挑出要打开的 PDF（跳过脚本路径与开关）"
```

---

### Task 6: 最近文件列表（纯逻辑）

**Files:**
- Create: `src/main/recent.ts`
- Test: `src/main/recent.test.ts`

- [ ] **Step 1: 写失败的测试 `src/main/recent.test.ts`**

```ts
// 最近文件的两个坑：同一个文件因为大小写或斜杠不同被记成两条；列表无上限越用越长。
import { describe, expect, it } from 'vitest';
import { RECENT_LIMIT, addRecent, removeRecent } from './recent.ts';

describe('最近文件列表', () => {
  // 钉住基本行为：新打开的排最前
  it('新打开的排最前', () => {
    const list = addRecent([{ path: 'C:\\a.pdf', openedAt: 1 }], 'C:\\b.pdf', 2);
    expect(list.map((e) => e.path)).toEqual(['C:\\b.pdf', 'C:\\a.pdf']);
  });

  // 钉住去重：重复打开同一个文件只能有一条，且移到最前
  it('重复打开同一文件只留一条并移到最前', () => {
    const list = addRecent(
      [{ path: 'C:\\a.pdf', openedAt: 1 }, { path: 'C:\\b.pdf', openedAt: 2 }],
      'C:\\a.pdf',
      3,
    );
    expect(list.map((e) => e.path)).toEqual(['C:\\a.pdf', 'C:\\b.pdf']);
  });

  // 钉住 Windows 的现实：大小写和斜杠方向不同是同一个文件
  it('大小写与斜杠方向不同视为同一文件', () => {
    const list = addRecent([{ path: 'C:\\Docs\\A.pdf', openedAt: 1 }], 'c:/docs/a.pdf', 2);
    expect(list).toHaveLength(1);
    expect(list[0]?.path).toBe('c:/docs/a.pdf'); // 存回用户这次给的原样写法
  });

  // 钉住上限：超出就截掉最旧的
  it('超过上限截掉最旧的', () => {
    const many = Array.from({ length: RECENT_LIMIT }, (_, i) => ({ path: `C:\\f${i}.pdf`, openedAt: i }));
    const list = addRecent(many, 'C:\\new.pdf', 999);
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]?.path).toBe('C:\\new.pdf');
    expect(list.some((e) => e.path === `C:\\f${RECENT_LIMIT - 1}.pdf`)).toBe(false);
  });

  // 钉住移除也按同一套路径比较规则，否则界面上点了移除却移不掉
  it('移除时大小写不敏感', () => {
    expect(removeRecent([{ path: 'C:\\A.pdf', openedAt: 1 }], 'c:\\a.pdf')).toEqual([]);
  });

  // 钉住移除不存在的条目不报错、不改动列表
  it('移除不存在的条目不改动列表', () => {
    const list = [{ path: 'C:\\a.pdf', openedAt: 1 }];
    expect(removeRecent(list, 'C:\\zzz.pdf')).toEqual(list);
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/recent.test.ts`
预期：报错，找不到 `./recent.ts`。

- [ ] **Step 3: 写 `src/main/recent.ts`**

```ts
export interface RecentEntry {
  path: string;
  openedAt: number;
}

export const RECENT_LIMIT = 20;

/**
 * 比较用的键。Windows 的路径大小写不敏感，而且用户给的路径可能用 / 也可能用 \，
 * 统一成小写反斜杠再比。存进列表的仍是用户这次给的原样写法。
 */
function key(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase();
}

export function addRecent(
  list: readonly RecentEntry[],
  path: string,
  now: number,
  limit = RECENT_LIMIT,
): RecentEntry[] {
  const k = key(path);
  return [{ path, openedAt: now }, ...list.filter((e) => key(e.path) !== k)].slice(0, limit);
}

export function removeRecent(list: readonly RecentEntry[], path: string): RecentEntry[] {
  const k = key(path);
  return list.filter((e) => key(e.path) !== k);
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/recent.test.ts`
预期：6 passed。

- [ ] **Step 5: 提交**

```powershell
git add src/main/recent.ts src/main/recent.test.ts
git commit -m "feat(m1a): 最近文件列表（Windows 路径大小写与斜杠归一、去重、上限截断）"
```

---

### Task 7: 文件授权白名单与 token（纯逻辑）

**Files:**
- Create: `src/main/authorized-files.ts`
- Test: `src/main/authorized-files.test.ts`

这是 spec §4.1 的安全边界。渲染进程拿到的永远只是一个 token，拿不到也猜不出别的路径。

- [ ] **Step 1: 写失败的测试 `src/main/authorized-files.test.ts`**

```ts
// 这张表是渲染进程能读到哪些文件的唯一闸门。漏一条就等于把「读任意路径」的能力交了出去。
import { describe, expect, it } from 'vitest';
import { createAuthorizedFiles } from './authorized-files.ts';

// 测试里用可预测的 token，省得断言随机值
function counting(): () => string {
  let n = 0;
  return () => `t${++n}`;
}

describe('文件授权白名单', () => {
  // 钉住默认拒绝：没授权过的 token 一律取不到路径
  it('没授权过的 token 取不到路径', () => {
    expect(createAuthorizedFiles(counting()).pathFor('t1')).toBeUndefined();
  });

  // 钉住正常路径
  it('授权后能用 token 取回路径', () => {
    const files = createAuthorizedFiles(counting());
    const token = files.authorize('C:\\a\\b.pdf');
    expect(files.pathFor(token)).toBe('C:\\a\\b.pdf');
  });

  // 钉住复用：同一文件重复授权不能每次发新 token，否则表随打开次数无限变长
  it('同一路径重复授权复用同一 token', () => {
    const files = createAuthorizedFiles(counting());
    expect(files.authorize('C:\\a.pdf')).toBe(files.authorize('C:\\a.pdf'));
  });

  // 钉住不同文件拿到不同 token
  it('不同路径拿到不同 token', () => {
    const files = createAuthorizedFiles(counting());
    expect(files.authorize('C:\\a.pdf')).not.toBe(files.authorize('C:\\b.pdf'));
  });

  // 钉住吊销：文档关掉后 token 必须立刻失效
  it('吊销后 token 立刻失效', () => {
    const files = createAuthorizedFiles(counting());
    const token = files.authorize('C:\\a.pdf');
    files.revoke(token);
    expect(files.pathFor(token)).toBeUndefined();
  });

  // 钉住吊销后重新授权会拿到新 token，不能把旧 token 又激活
  it('吊销后重新授权拿到新 token', () => {
    const files = createAuthorizedFiles(counting());
    const first = files.authorize('C:\\a.pdf');
    files.revoke(first);
    const second = files.authorize('C:\\a.pdf');
    expect(second).not.toBe(first);
    expect(files.pathFor(first)).toBeUndefined();
    expect(files.pathFor(second)).toBe('C:\\a.pdf');
  });

  // 钉住吊销不存在的 token 不报错
  it('吊销不存在的 token 不报错', () => {
    expect(() => createAuthorizedFiles(counting()).revoke('nope')).not.toThrow();
  });

  // 钉住全部吊销（退出前清表）
  it('全部吊销后都取不到', () => {
    const files = createAuthorizedFiles(counting());
    const a = files.authorize('C:\\a.pdf');
    const b = files.authorize('C:\\b.pdf');
    files.revokeAll();
    expect(files.pathFor(a)).toBeUndefined();
    expect(files.pathFor(b)).toBeUndefined();
  });

  // 钉住真实 token 不可猜：默认实现必须是足够长的随机 hex
  it('默认 token 是 64 位十六进制随机串', () => {
    const token = createAuthorizedFiles().authorize('C:\\a.pdf');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/authorized-files.test.ts`
预期：报错，找不到 `./authorized-files.ts`。

- [ ] **Step 3: 写 `src/main/authorized-files.ts`**

```ts
import { randomBytes } from 'node:crypto';

export interface AuthorizedFiles {
  /** 把一个绝对真实路径加进白名单，返回给渲染进程用的 token。 */
  authorize(realPath: string): string;
  pathFor(token: string): string | undefined;
  revoke(token: string): void;
  revokeAll(): void;
}

/**
 * 渲染进程能读到的文件，只有这张表里的。
 *
 * token 的有效期是「到显式 revoke（文档关闭）或进程退出」，**不是一次性的**：
 * 渲染进程对同一文件会多次取字节（分块渲染、范围请求、重新打开），
 * 一次性 token 会让文件读到一半就失效。
 */
export function createAuthorizedFiles(
  newToken: () => string = () => randomBytes(32).toString('hex'),
): AuthorizedFiles {
  const byToken = new Map<string, string>();
  const byPath = new Map<string, string>();

  return {
    authorize(realPath) {
      const existing = byPath.get(realPath);
      if (existing !== undefined) return existing;
      const token = newToken();
      byToken.set(token, realPath);
      byPath.set(realPath, token);
      return token;
    },
    pathFor(token) {
      return byToken.get(token);
    },
    revoke(token) {
      const path = byToken.get(token);
      if (path === undefined) return;
      byToken.delete(token);
      byPath.delete(path);
    },
    revokeAll() {
      byToken.clear();
      byPath.clear();
    },
  };
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/authorized-files.test.ts`
预期：9 passed。

- [ ] **Step 5: 提交**

```powershell
git add src/main/authorized-files.ts src/main/authorized-files.test.ts
git commit -m "feat(m1a): 文件授权白名单与 token（有效期到吊销，不是一次性；同一路径复用）"
```

---

### Task 8: 日志与轮转

**Files:**
- Create: `src/main/logger.ts`
- Test: `src/main/logger.test.ts`

- [ ] **Step 1: 写失败的测试 `src/main/logger.test.ts`**

```ts
// 日志轮转写错的后果是日志把磁盘吃满，或者排查时发现历史被覆盖了。
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_FILES, createLogger, rotateIfNeeded } from './logger.ts';

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'kaijuan-log-'));
}

describe('日志轮转', () => {
  // 钉住没到上限不要乱动文件
  it('没到上限不轮转', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'kaijuan.log'), 'x'.repeat(10), 'utf8');
    rotateIfNeeded(dir, 1000);
    expect(existsSync(join(dir, 'kaijuan.log.1'))).toBe(false);
  });

  // 钉住到了上限就把当前文件改名成 .1
  it('到上限后当前文件变成 .1', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'kaijuan.log'), 'y'.repeat(100), 'utf8');
    rotateIfNeeded(dir, 50);
    expect(readFileSync(join(dir, 'kaijuan.log.1'), 'utf8')).toBe('y'.repeat(100));
    expect(existsSync(join(dir, 'kaijuan.log'))).toBe(false);
  });

  // 钉住历史依次后移，且最旧的那个被删掉——别无限堆积
  it('历史依次后移且最旧的被删', () => {
    const dir = tmp();
    for (let i = 1; i < MAX_FILES; i++) writeFileSync(join(dir, `kaijuan.log.${i}`), `old${i}`, 'utf8');
    writeFileSync(join(dir, 'kaijuan.log'), 'z'.repeat(100), 'utf8');
    rotateIfNeeded(dir, 50);
    expect(readFileSync(join(dir, 'kaijuan.log.1'), 'utf8')).toBe('z'.repeat(100));
    expect(readFileSync(join(dir, 'kaijuan.log.2'), 'utf8')).toBe('old1');
    expect(readdirSync(dir)).toHaveLength(MAX_FILES);
  });

  // 钉住目录不存在时自己建，别让第一条日志就把程序搞崩
  it('目录不存在时自动建好并能写入', () => {
    const dir = join(tmp(), 'nested', 'logs');
    createLogger(dir).info('第一条');
    expect(readFileSync(join(dir, 'kaijuan.log'), 'utf8')).toContain('INFO 第一条');
  });

  // 钉住异常被记成可读的一行，而不是 [object Object]
  it('异常记下堆栈', () => {
    const dir = tmp();
    createLogger(dir).error('打开失败', new Error('文件被占用'));
    const text = readFileSync(join(dir, 'kaijuan.log'), 'utf8');
    expect(text).toContain('ERROR 打开失败');
    expect(text).toContain('文件被占用');
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/logger.test.ts`
预期：报错，找不到 `./logger.ts`。

- [ ] **Step 3: 写 `src/main/logger.ts`**

```ts
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_FILES = 5;

export interface Logger {
  info(message: string): void;
  error(message: string, cause?: unknown): void;
}

/**
 * 当前日志满了就 kaijuan.log → .1，.1 → .2 ……，最旧的删掉。
 *
 * ⚠️ 设计 §8：日志里只写得下「发生了什么」和文件路径。
 * 文件内容、识别出的文字、密码一律不许进来。
 */
export function rotateIfNeeded(dir: string, maxBytes = MAX_BYTES, maxFiles = MAX_FILES): void {
  const current = join(dir, 'kaijuan.log');
  if (!existsSync(current) || statSync(current).size < maxBytes) return;

  const oldest = join(dir, `kaijuan.log.${maxFiles - 1}`);
  if (existsSync(oldest)) rmSync(oldest);
  for (let i = maxFiles - 2; i >= 1; i--) {
    const from = join(dir, `kaijuan.log.${i}`);
    if (existsSync(from)) renameSync(from, join(dir, `kaijuan.log.${i + 1}`));
  }
  renameSync(current, join(dir, 'kaijuan.log.1'));
}

export function createLogger(dir: string): Logger {
  mkdirSync(dir, { recursive: true });
  const write = (level: string, message: string): void => {
    rotateIfNeeded(dir);
    appendFileSync(join(dir, 'kaijuan.log'), `${new Date().toISOString()} ${level} ${message}\n`, 'utf8');
  };
  return {
    info: (message) => write('INFO', message),
    error: (message, cause) => {
      const detail = cause instanceof Error ? (cause.stack ?? cause.message) : cause === undefined ? '' : String(cause);
      write('ERROR', detail === '' ? message : `${message}: ${detail}`);
    },
  };
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/logger.test.ts`
预期：5 passed。

- [ ] **Step 5: 提交**

```powershell
git add src/main/logger.ts src/main/logger.test.ts
git commit -m "feat(m1a): 日志与按大小轮转（最多 5 个 × 2 MB，不写文件内容与密码）"
```

---

### Task 9: IPC 协议类型与 preload 白名单

**Files:**
- Create: `src/shared/ipc.ts`
- Create: `src/shared/jobs.ts`
- Modify: `src/preload/index.ts`
- Create: `src/preload/index.d.ts`

- [ ] **Step 1: 写 `src/shared/jobs.ts`**

```ts
// 任务协议。M1a 只有 smoke 一种，M4/M5 再加 ocr / compress / encrypt / merge。
export interface SmokeRequest {
  kind: 'smoke';
}

export type JobRequest = SmokeRequest;

export interface SmokeOk {
  ok: true;
  pageCount: number;
  pngBytes: number;
  fontBytes: number;
  ms: number;
}

export interface JobFailed {
  ok: false;
  error: string;
}

export type JobResult = SmokeOk | JobFailed;
```

- [ ] **Step 2: 写 `src/shared/ipc.ts`**

```ts
// 主进程与渲染进程之间的全部约定。通道名只在这里出现，别在各处写字面量。
import type { JobRequest, JobResult } from './jobs.ts';

export const CH = {
  windowMinimize: 'window:minimize',
  windowMaximizeToggle: 'window:maximizeToggle',
  windowClose: 'window:close',
  windowState: 'window:state',
  appInfo: 'app:info',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterStatus: 'updater:status',
  dialogOpenFile: 'dialog:openFile',
  fileAuthorize: 'file:authorize',
  recentList: 'recent:list',
  recentRemove: 'recent:remove',
  logWrite: 'log:write',
  logRevealFolder: 'log:revealFolder',
  shellOpenPath: 'shell:openPath',
  jobsRun: 'jobs:run',
  openFile: 'open-file',
} as const;

export interface WindowState {
  maximized: boolean;
}

export interface AppInfo {
  version: string;
  prerelease: boolean;
  userData: string;
  logDir: string;
  packaged: boolean;
}

export type UpdaterStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'none' }
  | { kind: 'downloading'; percent: number }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string };

/** file:authorize 的结果。url 就是渲染进程可以直接 fetch 的那个地址。 */
export interface AuthorizedFile {
  url: string;
  token: string;
  path: string;
}

export interface RecentItem {
  path: string;
  openedAt: number;
  missing: boolean;
}

export interface KaijuanApi {
  window: {
    minimize(): void;
    maximizeToggle(): void;
    close(): void;
    onState(cb: (state: WindowState) => void): () => void;
  };
  app: {
    info(): Promise<AppInfo>;
  };
  updater: {
    check(): Promise<void>;
    install(): void;
    onStatus(cb: (status: UpdaterStatus) => void): () => void;
  };
  dialog: {
    openFile(): Promise<string | undefined>;
  };
  files: {
    authorize(path: string): Promise<AuthorizedFile>;
  };
  recent: {
    list(): Promise<RecentItem[]>;
    remove(path: string): Promise<RecentItem[]>;
  };
  log: {
    write(message: string): void;
    revealFolder(): void;
  };
  shell: {
    openPath(path: string): void;
  };
  jobs: {
    run(request: JobRequest): Promise<JobResult>;
  };
  onOpenFile(cb: (path: string) => void): () => void;
}
```

- [ ] **Step 3: 写 `src/preload/index.ts`**

```ts
// 渲染进程唯一能看到的桥。只有这里列出的方法存在，别的一概没有。
import { contextBridge, ipcRenderer } from 'electron';
import { CH } from '../shared/ipc.ts';
import type { AppInfo, AuthorizedFile, KaijuanApi, RecentItem, UpdaterStatus, WindowState } from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.off(channel, listener);
  };
}

const api: KaijuanApi = {
  window: {
    minimize: () => ipcRenderer.send(CH.windowMinimize),
    maximizeToggle: () => ipcRenderer.send(CH.windowMaximizeToggle),
    close: () => ipcRenderer.send(CH.windowClose),
    onState: (cb) => subscribe<WindowState>(CH.windowState, cb),
  },
  app: {
    info: () => ipcRenderer.invoke(CH.appInfo) as Promise<AppInfo>,
  },
  updater: {
    check: () => ipcRenderer.invoke(CH.updaterCheck) as Promise<void>,
    install: () => ipcRenderer.send(CH.updaterInstall),
    onStatus: (cb) => subscribe<UpdaterStatus>(CH.updaterStatus, cb),
  },
  dialog: {
    openFile: () => ipcRenderer.invoke(CH.dialogOpenFile) as Promise<string | undefined>,
  },
  files: {
    authorize: (path) => ipcRenderer.invoke(CH.fileAuthorize, path) as Promise<AuthorizedFile>,
  },
  recent: {
    list: () => ipcRenderer.invoke(CH.recentList) as Promise<RecentItem[]>,
    remove: (path) => ipcRenderer.invoke(CH.recentRemove, path) as Promise<RecentItem[]>,
  },
  log: {
    write: (message) => ipcRenderer.send(CH.logWrite, message),
    revealFolder: () => ipcRenderer.send(CH.logRevealFolder),
  },
  shell: {
    openPath: (path) => ipcRenderer.send(CH.shellOpenPath, path),
  },
  jobs: {
    run: (request: JobRequest) => ipcRenderer.invoke(CH.jobsRun, request) as Promise<JobResult>,
  },
  onOpenFile: (cb) => subscribe<string>(CH.openFile, cb),
};

contextBridge.exposeInMainWorld('kaijuan', api);
```

- [ ] **Step 4: 写 `src/preload/index.d.ts`**

```ts
import type { KaijuanApi } from '../shared/ipc.ts';

declare global {
  interface Window {
    kaijuan: KaijuanApi;
  }
}
```

- [ ] **Step 5: typecheck 过**

运行：`npm run typecheck`
预期：无错误。

- [ ] **Step 6: 提交**

```powershell
git add src/shared src/preload
git commit -m "feat(m1a): IPC 协议类型（通道名集中一处）与 preload 白名单桥"
```

---

### Task 10: JSON 持久化与窗口创建

**Files:**
- Create: `src/main/store.ts`
- Create: `src/main/window.ts`
- Modify: `src/main/index.ts`

- [ ] **Step 1: 写 `src/main/store.ts`**

```ts
import { app } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Bounds } from './geometry.ts';
import type { RecentEntry } from './recent.ts';

export interface Persisted {
  window?: Bounds & { maximized: boolean };
  recent?: RecentEntry[];
}

function file(): string {
  return join(app.getPath('userData'), 'state.json');
}

/** 读不出来就用空状态：第一次启动、文件被人改坏、磁盘读失败都走这条，不弹错。 */
export function load(): Persisted {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Persisted;
  } catch {
    return {};
  }
}

/**
 * 先写同目录临时文件，再改名覆盖。写一半断电也不会留下半份坏 JSON。
 * M2 的「原子保存」用的是同一套路，到时候抽成公共函数。
 */
export function save(next: Persisted): void {
  const target = file();
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameSync(tmp, target);
}

export function update(patch: Partial<Persisted>): void {
  save({ ...load(), ...patch });
}
```

- [ ] **Step 2: 写 `src/main/window.ts`**

```ts
import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import { MIN_SIZE, resolveBounds } from './geometry.ts';
import type { Logger } from './logger.ts';
import * as store from './store.ts';
import { RENDERER_ORIGIN } from './protocol.ts';

export function createWindow(log: Logger): BrowserWindow {
  const saved = store.load().window;
  const bounds = resolveBounds(saved, screen.getAllDisplays(), screen.getPrimaryDisplay());

  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    // 无边框：标签栏那一条自己当标题栏（设计 §5）。拖动区在渲染进程里用 -webkit-app-region 标。
    frame: false,
    backgroundColor: '#f3f4f6',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (saved?.maximized === true) win.maximize();
  win.once('ready-to-show', () => win.show());

  // 最大化状态变了要推给渲染进程：自绘的那个按钮图标得跟着换
  const pushState = (): void => {
    if (!win.isDestroyed()) win.webContents.send(CH.windowState, { maximized: win.isMaximized() });
  };
  win.on('maximize', pushState);
  win.on('unmaximize', pushState);
  win.webContents.on('did-finish-load', pushState);

  win.on('close', () => {
    // getNormalBounds 给的是「没最大化时」的位置，正是下次要恢复的那个
    const b = win.getNormalBounds();
    store.update({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() } });
  });

  // 设计 §8：界面进程崩了就重载窗口，别留一个白屏让用户以为程序死了。
  // 'clean-exit' 是正常关闭引起的，不重载，否则关窗时会又开一个。
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`界面进程异常退出（${details.reason}）`);
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) win.reload();
  });

  if (process.env.ELECTRON_RENDERER_URL !== undefined) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadURL(`${RENDERER_ORIGIN}/index.html`);
  }
  return win;
}
```

- [ ] **Step 3: 暂时让 `src/main/index.ts` 用新的 createWindow**

把 `src/main/index.ts` 里原来的 `createWindow` 整段删掉，改成：

```ts
// 主进程入口。单实例、协议、IPC、更新在后面的 Task 里接进来。
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { createLogger } from './logger.ts';
import { registerSchemes } from './protocol.ts';
import { createWindow } from './window.ts';

// ⚠️ 必须在 app ready 之前，且只能调一次。
registerSchemes();

let win: BrowserWindow | undefined;

void app.whenReady().then(() => {
  win = createWindow(createLogger(join(app.getPath('userData'), 'logs')));
});

app.on('window-all-closed', () => {
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});

export function mainWindow(): BrowserWindow | undefined {
  return win;
}
```

`./protocol.ts` 下一个 Task 才写，所以这一步 typecheck 会失败——**这是预期的**，Task 11 补上。

- [ ] **Step 4: 提交**

```powershell
git add src/main/store.ts src/main/window.ts src/main/index.ts
git commit -m "feat(m1a): userData 下的原子 JSON 持久化与无边框窗口（几何记忆 + 最大化状态推送）"
```

---

### Task 11: 两个自定义协议与 CSP

**Files:**
- Create: `src/main/protocol.ts`
- Test: `src/main/protocol.test.ts`

- [ ] **Step 1: 写失败的测试 `src/main/protocol.test.ts`**

只测纯逻辑那两个函数（真正的 `protocol.handle` 要在 Electron 里才能跑，归 Task 18 的 E2E）。

```ts
// app:// 按路径取文件，所以必须堵住穿越；kaijuan-file:// 只认 host 位的 token，
// 路径段一概不认——那样整类穿越问题根本不存在。
import { describe, expect, it } from 'vitest';
import { CSP, resolveAppAsset, resolveFileToken } from './protocol.ts';

const ROOT = 'C:\\app\\out\\renderer';

describe('app:// 取资源', () => {
  // 钉住根路径给首页
  it('根路径给 index.html', () => {
    expect(resolveAppAsset(ROOT, '/')).toBe('C:\\app\\out\\renderer\\index.html');
  });

  // 钉住普通资源
  it('普通资源按相对路径取', () => {
    expect(resolveAppAsset(ROOT, '/assets/main.js')).toBe('C:\\app\\out\\renderer\\assets\\main.js');
  });

  // 钉住穿越被拒：app://kaijuan/../../secret.txt 不能读到 out 外面
  it('往上穿越的路径一律拒绝', () => {
    expect(resolveAppAsset(ROOT, '/../../secret.txt')).toBeUndefined();
    expect(resolveAppAsset(ROOT, '/..%2F..%2Fsecret.txt')).toBeUndefined();
  });

  // 钉住编码后的穿越也要拒：%2e%2e 就是 ..
  it('百分号编码的穿越也拒绝', () => {
    expect(resolveAppAsset(ROOT, '/%2e%2e/%2e%2e/secret.txt')).toBeUndefined();
  });

  // 钉住 CSP 带着 wasm-unsafe-eval：少了它 PDFium wasm 编译不过，M1b 直接打不开文件
  it('CSP 允许 wasm 编译', () => {
    expect(CSP).toContain("'wasm-unsafe-eval'");
    expect(CSP).toContain("object-src 'none'");
  });
});

describe('kaijuan-file:// 取 token', () => {
  // 钉住正常形态：token 在 host 位
  it('token 在 host 位', () => {
    expect(resolveFileToken('kaijuan-file://abc123')).toBe('abc123');
    expect(resolveFileToken('kaijuan-file://abc123/')).toBe('abc123');
  });

  // 钉住带路径段的一律不认：不给穿越留任何入口
  it('带路径段的一律不认', () => {
    expect(resolveFileToken('kaijuan-file://abc123/../../x')).toBeUndefined();
    expect(resolveFileToken('kaijuan-file://abc123/anything')).toBeUndefined();
  });

  // 钉住没有 host 的形态不认
  it('没有 token 不认', () => {
    expect(resolveFileToken('kaijuan-file:///')).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run src/main/protocol.test.ts`
预期：报错，找不到 `./protocol.ts`。

- [ ] **Step 3: 写 `src/main/protocol.ts`**

```ts
import { net, protocol } from 'electron';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AuthorizedFiles } from './authorized-files.ts';

export const APP_SCHEME = 'app';
export const FILE_SCHEME = 'kaijuan-file';
/** 生产环境下渲染进程的 origin。kaijuan-file:// 的授权判断只认它。 */
export const RENDERER_ORIGIN = `${APP_SCHEME}://kaijuan`;

export const CSP = [
  "default-src 'self' app:",
  // ⚠️ 少了 wasm-unsafe-eval，PDFium wasm 编译不过，M1b 直接打不开文件
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: kaijuan-file:",
  "connect-src 'self' app: kaijuan-file:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

/**
 * 必须在 app ready 之前调用，而且只能调一次（Electron 的硬要求）。
 * standard 让相对路径子资源能解析；supportFetchAPI + stream 让 EmbedPDF 能 fetch 并流式读。
 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/** 把 app:// 的路径映射到渲染产物目录里的真实文件。往上穿越就返回 undefined。 */
export function resolveAppAsset(rendererDir: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined; // 坏的百分号编码
  }
  const target = resolve(join(rendererDir, decoded === '/' ? 'index.html' : decoded));
  const rel = relative(rendererDir, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return target;
}

/** kaijuan-file://<token> —— token 在 host 位，路径段一概不认。 */
export function resolveFileToken(url: string): string | undefined {
  const parsed = new URL(url);
  if (parsed.hostname === '') return undefined;
  if (parsed.pathname !== '' && parsed.pathname !== '/') return undefined;
  return parsed.hostname;
}

export function handleSchemes(
  rendererDir: string,
  files: AuthorizedFiles,
  allowedOrigins: readonly string[],
): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const target = resolveAppAsset(rendererDir, new URL(request.url).pathname);
    if (target === undefined) return new Response('forbidden', { status: 403 });
    const upstream = await net.fetch(pathToFileURL(target).toString());
    const headers = new Headers(upstream.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(upstream.body, { status: upstream.status, headers });
  });

  protocol.handle(FILE_SCHEME, async (request) => {
    // initiatorOrigin 不受页面控制，referrer 受——授权判断必须用前者（Electron 文档明确说明）。
    const origin = request.initiatorOrigin;
    if (origin !== undefined && !allowedOrigins.includes(origin)) {
      return new Response('forbidden', { status: 403 });
    }
    const token = resolveFileToken(request.url);
    const path = token === undefined ? undefined : files.pathFor(token);
    if (path === undefined) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(path).toString());
  });
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run src/main/protocol.test.ts`
预期：8 passed。

- [ ] **Step 5: typecheck 过**

运行：`npm run typecheck`
预期：无错误（Task 10 Step 3 留下的缺口这一步补齐）。

- [ ] **Step 6: 提交**

```powershell
git add src/main/protocol.ts src/main/protocol.test.ts
git commit -m "feat(m1a): app:// 与 kaijuan-file:// 两个协议（穿越拦截、token 在 host 位、CSP 带 wasm-unsafe-eval）"
```

---

### Task 12: 任务进程调度与 smoke 任务

**Files:**
- Modify: `src/jobs/index.ts`
- Create: `src/main/jobs.ts`
- Modify: `electron-builder.yml`（Task 16 建，本 Task 先不碰）

这一步结清 **M0 第 6 项的遗留待办**：M0 只在 `child_process.fork` 里验过，这里换成真实的 `utilityProcess`。

- [ ] **Step 1: 写 `src/jobs/index.ts`**

```ts
// 任务进程。跑在 Electron 的 utilityProcess 里：有 Node API，没有 DOM，崩了只死自己。
// M1a 只有 smoke 一种任务，用来证明 PDFium wasm 在这个进程里真的能跑。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';

/**
 * 回退字体的位置。打包后由 electron-builder 的 extraResources 放到 resources/fonts/ 下；
 * 开发时直接从 node_modules 读。M1b 真正渲染中文要靠它（M0 第 9 项：不配的话中文整段消失）。
 */
function notoSansScPath(): string {
  return process.env.KAIJUAN_FONT_DIR !== undefined
    ? join(process.env.KAIJUAN_FONT_DIR, 'NotoSansHans-Regular.otf')
    : join(__dirname, '../../node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');
}

async function smoke(): Promise<JobResult> {
  const t0 = performance.now();
  const font = await readFile(notoSansScPath());
  // ⚠️ 别去掉 prefer: 'wasm'：3.6.0 的 win32-x64 原生运行时启动就报
  // the last-resort font did not register（M0 报告「环境问题」第 1 条）。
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
  await doc.close();
  await engine.destroy();
  return {
    ok: true,
    pageCount,
    pngBytes: img.source.bytes.length,
    fontBytes: font.length,
    ms: Math.round(performance.now() - t0),
  };
}

process.parentPort.on('message', (event) => {
  const request = event.data as JobRequest;
  void (async () => {
    try {
      if (request.kind !== 'smoke') throw new Error(`未知任务类型 ${String(request.kind)}`);
      process.parentPort.postMessage(await smoke());
    } catch (err) {
      process.parentPort.postMessage({
        ok: false,
        error: err instanceof Error ? (err.stack ?? err.message) : String(err),
      } satisfies JobResult);
    }
  })();
});
```

- [ ] **Step 2: 写 `src/main/jobs.ts`**

```ts
import { utilityProcess } from 'electron';
import { join } from 'node:path';
import type { JobRequest, JobResult } from '../shared/jobs.ts';

const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * 派一个任务给独立的任务进程，拿到结果就把它杀掉。
 * 任务进程崩溃或超时只让这一个任务失败（设计 §8），不影响主进程和已打开的文档。
 */
export function runJob(request: JobRequest, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<JobResult> {
  return new Promise((resolve) => {
    // jobs.cjs 和 index.cjs 是同一次构建的两个产物，都在 out/main 下
    const child = utilityProcess.fork(join(__dirname, 'jobs.cjs'), [], {
      serviceName: `kaijuan-${request.kind}`,
      env: process.env,
    });
    let settled = false;
    const finish = (result: JobResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: `任务 ${request.kind} 超过 ${timeoutMs} ms 没有返回` }),
      timeoutMs,
    );
    // postMessage 要等进程真的起来，所以挂在 spawn 上
    child.on('spawn', () => child.postMessage(request));
    child.on('message', (message) => finish(message as JobResult));
    child.on('exit', (code) => finish({ ok: false, error: `任务进程退出码 ${code}` }));
  });
}
```

- [ ] **Step 3: 在 `src/main/index.ts` 里加 `--smoke-job` 入口**

在 `void app.whenReady().then(...)` 之前加入这一段，并把原来的 `.then` 体改成下面的样子：

```ts
import { runJob } from './jobs.ts';

/** `npm run m1:child` 走这条：跑一次 smoke，把结果打到 stdout，然后退出。不开窗口。 */
async function runSmokeAndExit(): Promise<never> {
  const result = await runJob({ kind: 'smoke' });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  app.exit(result.ok ? 0 : 1);
  throw new Error('unreachable');
}

void app.whenReady().then(async () => {
  if (process.argv.includes('--smoke-job')) {
    await runSmokeAndExit();
    return;
  }
  win = createWindow(createLogger(join(app.getPath('userData'), 'logs')));
});
```

（Task 13 会把这段整体重写成带日志、单实例和 IPC 的最终形态，这里先保持能跑。）

- [ ] **Step 4: 加 `m1:child` 脚本**

`package.json` 的 scripts 里加：

```json
    "m1:child": "npm run build:app && electron . --smoke-job"
```

- [ ] **Step 5: 跑一次，确认真实 utilityProcess 里 PDFium wasm 能跑**

运行：`npm run m1:child`
预期：最后一行是一行 JSON，形如

```json
{"ok":true,"pageCount":3,"pngBytes":104751,"fontBytes":8200000,"ms":1400}
```

判据：`ok` 为 `true`、`pageCount` 至少 3（`wps/contract.pdf` 的页数）、`pngBytes` 大于 0、`fontBytes` 大于 0。

`ok` 为 `false` 时按 `error` 分两种处理：

- 含 `last-resort font did not register` → `localEngine` 的 `runtime: { prefer: 'wasm' }` 被漏掉了，回 Step 1 补上。
- 含 `ENOENT` 且路径指向样本 → `KAIJUAN_SAMPLES` 没指对，先 `npm run samples` 重建样本。
- 其他 → **第 6 项的复核判不过**，按设计的退路把任务进程里的页面操作改成 `@cantoo/pdf-lib`，并在收尾报告里写明报错原文。

- [ ] **Step 6: 提交**

```powershell
git add src/jobs/index.ts src/main/jobs.ts src/main/index.ts package.json
git commit -m "feat(m1a): 真实 utilityProcess 里跑通 EmbedPDF wasm（结清 M0 第 6 项遗留），带超时与崩溃隔离"
```

---

### Task 13: IPC handler 与单实例、文件关联

**Files:**
- Create: `src/main/ipc.ts`
- Modify: `src/main/index.ts`

- [ ] **Step 1: 写 `src/main/ipc.ts`**

```ts
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import type { AppInfo, AuthorizedFile, RecentItem } from '../shared/ipc.ts';
import type { JobRequest, JobResult } from '../shared/jobs.ts';
import type { AuthorizedFiles } from './authorized-files.ts';
import { runJob } from './jobs.ts';
import type { Logger } from './logger.ts';
import { FILE_SCHEME } from './protocol.ts';
import { addRecent, removeRecent } from './recent.ts';
import * as store from './store.ts';

export interface IpcDeps {
  files: AuthorizedFiles;
  log: Logger;
  logDir: string;
  window: () => BrowserWindow | undefined;
}

function recentItems(): RecentItem[] {
  return (store.load().recent ?? []).map((e) => ({ ...e, missing: !existsSync(e.path) }));
}

export function noteOpened(path: string): void {
  store.update({ recent: addRecent(store.load().recent ?? [], path, Date.now()) });
}

export function registerIpc(deps: IpcDeps): void {
  const { files, log, logDir } = deps;

  ipcMain.on(CH.windowMinimize, () => deps.window()?.minimize());
  ipcMain.on(CH.windowMaximizeToggle, () => {
    const win = deps.window();
    if (win === undefined) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on(CH.windowClose, () => deps.window()?.close());

  ipcMain.handle(CH.appInfo, (): AppInfo => ({
    version: app.getVersion(),
    prerelease: app.getVersion().includes('-'),
    userData: app.getPath('userData'),
    logDir,
    packaged: app.isPackaged,
  }));

  ipcMain.handle(CH.dialogOpenFile, async (): Promise<string | undefined> => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });

  ipcMain.handle(CH.fileAuthorize, (_e, path: unknown): AuthorizedFile => {
    if (typeof path !== 'string' || path === '') throw new Error('授权需要一个文件路径');
    // 先解成绝对真实路径（解符号链接）再入表，免得同一文件有多种写法
    const real = realpathSync.native(path);
    const token = files.authorize(real);
    noteOpened(real);
    log.info(`授权读取 ${real}`);
    return { url: `${FILE_SCHEME}://${token}`, token, path: real };
  });

  ipcMain.handle(CH.recentList, (): RecentItem[] => recentItems());
  ipcMain.handle(CH.recentRemove, (_e, path: unknown): RecentItem[] => {
    if (typeof path !== 'string') throw new Error('移除需要一个文件路径');
    store.update({ recent: removeRecent(store.load().recent ?? [], path) });
    return recentItems();
  });

  ipcMain.on(CH.logWrite, (_e, message: unknown) => {
    if (typeof message === 'string') log.info(`[界面] ${message}`);
  });
  ipcMain.on(CH.logRevealFolder, () => {
    void shell.openPath(logDir);
  });
  ipcMain.on(CH.shellOpenPath, (_e, path: unknown) => {
    if (typeof path === 'string') void shell.showItemInFolder(path);
  });

  ipcMain.handle(CH.jobsRun, async (_e, request: unknown): Promise<JobResult> => {
    const req = request as JobRequest;
    if (req?.kind !== 'smoke') return { ok: false, error: `未知任务类型 ${String(req?.kind)}` };
    log.info(`派任务 ${req.kind}`);
    return runJob(req);
  });
}

export function rendererDir(): string {
  return join(__dirname, '../renderer');
}
```

- [ ] **Step 2: 改写 `src/main/index.ts`，接上单实例、协议、IPC**

```ts
// 主进程入口。
import { BrowserWindow, app } from 'electron';
import { join } from 'node:path';
import { CH } from '../shared/ipc.ts';
import { pdfPathFromArgv } from './argv.ts';
import { createAuthorizedFiles } from './authorized-files.ts';
import { runJob } from './jobs.ts';
import { createLogger } from './logger.ts';
import { RENDERER_ORIGIN, handleSchemes, registerSchemes } from './protocol.ts';
import { noteOpened, registerIpc, rendererDir } from './ipc.ts';
import { createWindow } from './window.ts';

// ⚠️ 必须在 app ready 之前，且只能调一次。
registerSchemes();

const files = createAuthorizedFiles();
let win: BrowserWindow | undefined;
let log: ReturnType<typeof createLogger> | undefined;

/** 单实例锁：第二次启动把文件交给已经开着的窗口，自己退出（设计 §5）。 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const path = pdfPathFromArgv(argv);
    if (win === undefined) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    if (path !== undefined) {
      noteOpened(path);
      log?.info(`第二实例送来 ${path}`);
      win.webContents.send(CH.openFile, path);
    }
  });

  void app.whenReady().then(async () => {
    const logDir = join(app.getPath('userData'), 'logs');
    log = createLogger(logDir);

    // 未预期的异常不吞掉：记日志（设计 §8）
    process.on('uncaughtException', (err) => log?.error('主进程未捕获异常', err));
    process.on('unhandledRejection', (reason) => log?.error('主进程未处理的 Promise 拒绝', reason));

    if (process.argv.includes('--smoke-job')) {
      const result = await runJob({ kind: 'smoke' });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      app.exit(result.ok ? 0 : 1);
      return;
    }

    const devOrigin =
      process.env.ELECTRON_RENDERER_URL === undefined
        ? undefined
        : new URL(process.env.ELECTRON_RENDERER_URL).origin;
    handleSchemes(rendererDir(), files, devOrigin === undefined ? [RENDERER_ORIGIN] : [RENDERER_ORIGIN, devOrigin]);

    registerIpc({ files, log, logDir, window: () => win });
    win = createWindow(log);

    // 第一次启动时双击带进来的文件
    const first = pdfPathFromArgv(process.argv);
    if (first !== undefined) {
      noteOpened(first);
      log.info(`启动参数带来 ${first}`);
      win.webContents.once('did-finish-load', () => win?.webContents.send(CH.openFile, first));
    }

    win.on('closed', () => {
      win = undefined;
    });
  });
}

app.on('window-all-closed', () => {
  files.revokeAll();
  app.quit(); // 只做 Windows，不保留 macOS 的「关窗不退出」行为
});
```

- [ ] **Step 3: typecheck 与全部单测**

```powershell
npm run typecheck
npm test
```

预期：typecheck 无错；Vitest **47 passed**（M0 的 `cer` 5 条 + geometry 7 + argv 7 + recent 6 +
authorized-files 9 + logger 5 + protocol 8）。

- [ ] **Step 4: 提交**

```powershell
git add src/main/ipc.ts src/main/index.ts
git commit -m "feat(m1a): IPC handler、单实例锁与文件关联参数（两条路径：启动参数与 second-instance）"
```

---

### Task 14: 无边框标题栏与骨架界面

**Files:**
- Create: `src/renderer/src/shell/TitleBar.tsx`
- Create: `src/renderer/src/shell/ErrorBoundary.tsx`
- Modify: `src/renderer/src/shell/App.tsx`
- Modify: `src/renderer/src/main.tsx`

- [ ] **Step 1: 写 `src/renderer/src/shell/TitleBar.tsx`**

```tsx
import { useEffect, useState, type CSSProperties } from 'react';

// -webkit-app-region 不在 React 的 CSSProperties 类型里，单独标一下
const DRAG = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as unknown as CSSProperties;

export function TitleBar(): React.JSX.Element {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => window.kaijuan.window.onState((s) => setMaximized(s.maximized)), []);

  return (
    <div className="flex h-8 shrink-0 items-center bg-zinc-200 select-none" style={DRAG}>
      <span className="px-3 text-xs text-zinc-700">开卷办公</span>
      {/* M1b 这里放标签栏（首页 + 文档标签） */}
      <div className="ml-auto flex" style={NO_DRAG}>
        <button
          type="button"
          aria-label="最小化"
          className="h-8 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.minimize()}
        >
          ─
        </button>
        <button
          type="button"
          aria-label={maximized ? '还原' : '最大化'}
          className="h-8 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.maximizeToggle()}
        >
          {maximized ? '❐' : '☐'}
        </button>
        <button
          type="button"
          aria-label="关闭"
          className="h-8 w-11 text-zinc-700 hover:bg-red-600 hover:text-white"
          onClick={() => window.kaijuan.window.close()}
        >
          ✕
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: 写 `src/renderer/src/shell/ErrorBoundary.tsx`**

设计 §8：界面出未预期的异常不能吞掉，要提示并告知日志位置。

```tsx
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  message?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = {};

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // 交给主进程记进日志文件：界面自己的 console 用户发不过来
    window.kaijuan.log.write(`界面异常 ${error.message}\n${info.componentStack ?? ''}`);
  }

  override render(): ReactNode {
    if (this.state.message === undefined) return this.props.children;
    return (
      <div className="space-y-3 p-6 text-sm">
        <div className="font-semibold">出错了</div>
        <div className="text-zinc-600">{this.state.message}</div>
        <button
          type="button"
          className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100"
          onClick={() => window.kaijuan.log.revealFolder()}
        >
          打开日志文件夹
        </button>
      </div>
    );
  }
}
```

- [ ] **Step 3: 在 `src/renderer/src/main.tsx` 里套上兜底并接住未捕获异常**

```tsx
import { createRoot } from 'react-dom/client';
import { App } from './shell/App.tsx';
import { ErrorBoundary } from './shell/ErrorBoundary.tsx';
import './styles.css';

// 设计 §8：不可预期的异常不吞掉，写进日志文件
window.addEventListener('error', (e) => window.kaijuan.log.write(`未捕获异常 ${e.message}`));
window.addEventListener('unhandledrejection', (e) =>
  window.kaijuan.log.write(`未处理的 Promise 拒绝 ${String(e.reason)}`),
);

const root = document.getElementById('root');
if (root === null) throw new Error('找不到 #root：index.html 被改坏了');
createRoot(root).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
```

- [ ] **Step 4: 写 `src/renderer/src/shell/App.tsx`**

M1a 的界面只需要证明这几条链路通了：窗口按钮、`app:info`、`open-file` 推送、`file:authorize` +
`kaijuan-file://` 真的能取到字节、任务进程、日志文件夹。

```tsx
import { useEffect, useState } from 'react';
import type { AppInfo, UpdaterStatus } from '@shared/ipc.ts';
import type { JobResult } from '@shared/jobs.ts';
import { TitleBar } from './TitleBar.tsx';

function statusText(s: UpdaterStatus): string {
  switch (s.kind) {
    case 'idle': return '未检查';
    case 'checking': return '正在检查更新…';
    case 'available': return `发现新版本 ${s.version}，正在下载`;
    case 'none': return '已是最新版本';
    case 'downloading': return `正在下载 ${s.percent}%`;
    case 'downloaded': return `${s.version} 已下载，重启后生效`;
    // 设计 §8：检查更新失败不弹窗，只在这里写明原因
    case 'error': return `上次检查更新失败：${s.message}`;
  }
}

export function App(): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo>();
  const [status, setStatus] = useState<UpdaterStatus>({ kind: 'idle' });
  const [opened, setOpened] = useState<string>();
  const [probe, setProbe] = useState<string>();
  const [job, setJob] = useState<JobResult>();

  useEffect(() => {
    void window.kaijuan.app.info().then(setInfo);
    const offStatus = window.kaijuan.updater.onStatus(setStatus);
    const offOpen = window.kaijuan.onOpenFile(setOpened);
    return () => {
      offStatus();
      offOpen();
    };
  }, []);

  /** 走一遍 file:authorize → fetch(kaijuan-file://…)，证明协议链路通了（还不解析 PDF）。 */
  async function openAndProbe(): Promise<void> {
    const path = await window.kaijuan.dialog.openFile();
    if (path === undefined) return;
    setOpened(path);
    const authorized = await window.kaijuan.files.authorize(path);
    const bytes = (await (await fetch(authorized.url)).arrayBuffer()).byteLength;
    setProbe(`${authorized.url} 读到 ${bytes.toLocaleString('zh-CN')} 字节`);
  }

  return (
    <div className="flex h-screen flex-col bg-zinc-50 text-zinc-800">
      <TitleBar />
      <main className="flex-1 space-y-4 overflow-auto p-6 text-sm">
        <h1 className="text-base font-semibold">开卷办公 · M1a 骨架</h1>
        <p className="text-zinc-500">这一版还打不开 PDF。它存在的意义是证明安装、启动、更新这条链路成立。</p>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">版本</div>
          <div>{info === undefined ? '读取中…' : `${info.version}${info.prerelease ? '（预发布）' : ''}`}</div>
          <div className="text-xs text-zinc-500">{statusText(status)}</div>
        </section>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">双击 .pdf 或拖进来的文件</div>
          <div className="font-mono text-xs break-all">{opened ?? '（还没有）'}</div>
          {probe !== undefined && <div className="font-mono text-xs break-all text-zinc-500">{probe}</div>}
        </section>

        <section className="space-y-1">
          <div className="text-xs font-semibold text-zinc-500">任务进程</div>
          <div className="font-mono text-xs break-all">
            {job === undefined ? '（还没跑）' : JSON.stringify(job)}
          </div>
        </section>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void openAndProbe()}>
            打开文件并验证协议
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void window.kaijuan.jobs.run({ kind: 'smoke' }).then(setJob)}>
            跑一次任务进程冒烟
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => void window.kaijuan.updater.check()}>
            检查更新
          </button>
          <button type="button" className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100" onClick={() => window.kaijuan.log.revealFolder()}>
            打开日志文件夹
          </button>
        </div>
      </main>
    </div>
  );
}
```

- [ ] **Step 5: 开发模式手测五条链路**

运行：`npm run dev`，然后依次确认：

| 操作 | 预期 |
|---|---|
| 点最大化按钮 | 窗口最大化，按钮图标从 ☐ 变 ❐；再点还原 |
| 拖标题栏空白处 | 窗口跟着走；双击标题栏空白处能最大化/还原 |
| 点「打开文件并验证协议」选一个 PDF | 路径显示出来，下面一行显示 `kaijuan-file://… 读到 N 字节`，N 等于文件实际大小 |
| 点「跑一次任务进程冒烟」 | 显示 `{"ok":true,"pageCount":3,…}` |
| 点「打开日志文件夹」 | 资源管理器打开 `%APPDATA%\kaijuan-office\logs`，里面有 `kaijuan.log` |

「读到 N 字节」那条不对就看主进程控制台：403 说明 `initiatorOrigin` 判断把开发源拦了，
检查 `handleSchemes` 的 `allowedOrigins` 是否带上了 `ELECTRON_RENDERER_URL` 的 origin。

- [ ] **Step 6: 提交**

```powershell
git add src/renderer/src
git commit -m "feat(m1a): 无边框标题栏与骨架界面（版本、更新状态、文件路径、协议取字节、任务冒烟）"
```

---

### Task 15: 许可证闸门

**Files:**
- Create: `tools/licenses/classify.ts`
- Test: `tools/licenses/classify.test.ts`
- Create: `tools/licenses/audit.ts`
- Test: `tools/licenses/audit.test.ts`
- Create: `tools/licenses/check.ts`
- Create: `tools/licenses/allowlist.json`
- Modify: `package.json`

- [ ] **Step 1: 写失败的测试 `tools/licenses/classify.test.ts`**

```ts
// 闸门的判据。放过一个 GPL 就意味着整个安装包得按 GPL 发布（设计 §2），
// 所以宁可多拦（要人确认），绝不能少拦。
import { describe, expect, it } from 'vitest';
import { classify } from './classify.ts';

describe('SPDX 表达式分类', () => {
  // 钉住常见宽松许可证一律放过
  it('常见宽松许可证放过', () => {
    for (const expr of ['MIT', 'ISC', '0BSD', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', 'CC0-1.0']) {
      expect(classify(expr)).toBe('permissive');
    }
  });

  // 钉住「随便挑一支都行」的双许可：有宽松分支就能过
  it('双许可里有宽松分支就放过', () => {
    expect(classify('(MIT OR CC0-1.0)')).toBe('permissive');
  });

  // 钉住异常条款只会放宽，不该因为没见过就拦下
  it('WITH 异常条款不影响判断', () => {
    expect(classify('Apache-2.0 WITH LLVM-exception')).toBe('permissive');
  });

  // 钉住强 copyleft 直接拒，而且白名单也救不了
  it('GPL 与 AGPL 直接拒', () => {
    expect(classify('GPL-3.0-only')).toBe('deny');
    expect(classify('GPL-2.0')).toBe('deny');
    expect(classify('AGPL-3.0')).toBe('deny');
  });

  // 钉住 \bGPL\b 不会把 LGPL 也误判成强 copyleft——两者义务完全不同
  it('LGPL 判成要人确认，不是直接拒', () => {
    expect(classify('LGPL-3.0-or-later')).toBe('review');
  });

  // 钉住本仓库的真实样本：sharp 的 Windows 二进制。AND 表示义务叠加，必须人确认
  it('sharp 的 AND 组合判成要人确认', () => {
    expect(classify('Apache-2.0 AND LGPL-3.0-or-later')).toBe('review');
    expect(classify('Apache-2.0 AND LGPL-3.0-or-later AND MIT')).toBe('review');
  });

  // 钉住「可以挑 MIT 但得有人记下挑了哪支」
  it('含 GPL 的双许可判成要人确认', () => {
    expect(classify('(GPL-2.0 OR MIT)')).toBe('review');
  });

  // 钉住缺失与未知绝不能当通过——静默放过等于闸门没装
  it('缺失与未知都要人确认', () => {
    expect(classify(undefined)).toBe('review');
    expect(classify('')).toBe('review');
    expect(classify('UNLICENSED')).toBe('review');
    expect(classify('UNKNOWN')).toBe('review');
    expect(classify('SEE LICENSE IN LICENSE.md')).toBe('review');
  });

  // 钉住没见过的名字走人确认，不走放过
  it('没见过的许可证要人确认', () => {
    expect(classify('WTFPL')).toBe('review');
  });
});
```

- [ ] **Step 2: 跑测试，确认失败**

运行：`npx vitest run tools/licenses/classify.test.ts`
预期：报错，找不到 `./classify.ts`。

- [ ] **Step 3: 写 `tools/licenses/classify.ts`**

```ts
export type LicenseClass = 'permissive' | 'review' | 'deny';

const PERMISSIVE = new Set(
  [
    'MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0',
    'OFL-1.1', 'SIL-OFL-1.1', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'BlueOak-1.0.0', 'Zlib',
  ].map((s) => s.toUpperCase()),
);

const isStrongCopyleft = (term: string): boolean => /^A?GPL(-|$)/i.test(term);
const isCopyleft = (term: string): boolean => /GPL/i.test(term);
const isPermissive = (term: string): boolean => PERMISSIVE.has(term.toUpperCase());

/**
 * 把 SPDX 表达式拆成若干「必须同时满足」的组，每组内是可以任选其一的分支。
 * `WITH <异常>` 先去掉：异常条款只会放宽条件，不影响判断。
 */
export function parseGroups(expr: string): string[][] {
  return expr
    .replace(/\s+WITH\s+[^\s()]+/gi, '')
    .replace(/[()]/g, ' ')
    .split(/\s+AND\s+/i)
    .map((group) =>
      group
        .split(/\s+OR\s+/i)
        .map((term) => term.trim())
        .filter((term) => term !== ''),
    )
    .filter((group) => group.length > 0);
}

export function classify(expr: string | undefined): LicenseClass {
  const raw = (expr ?? '').trim();
  if (raw === '' || /^(UNKNOWN|UNLICENSED)$/i.test(raw) || /^SEE LICENSE IN/i.test(raw)) return 'review';

  const groups = parseGroups(raw);
  if (groups.length === 0) return 'review';

  // 某一组里所有分支都是强 copyleft → 没得挑，整个安装包就得按 GPL 发布。直接拒，白名单也不收。
  if (groups.some((group) => group.every(isStrongCopyleft))) return 'deny';
  // 出现任何 copyleft（含 LGPL）→ 有义务要履行，必须有人确认并记下来
  if (groups.some((group) => group.some(isCopyleft))) return 'review';
  // 每一组都有宽松分支可选 → 过
  return groups.every((group) => group.some(isPermissive)) ? 'permissive' : 'review';
}
```

- [ ] **Step 4: 跑测试，确认通过**

运行：`npx vitest run tools/licenses/classify.test.ts`
预期：9 passed。

- [ ] **Step 5: 写失败的测试 `tools/licenses/audit.test.ts`**

```ts
// 报告的口径：deny 一律失败且白名单无效；review 只有在白名单里「同名同版本同许可证」才放过。
import { describe, expect, it } from 'vitest';
import { audit } from './audit.ts';

const ENTRY = { reason: '动态链接，已在 notices 里给出源码获取途径', confirmedBy: 'nick', date: '2026-12-08' };

describe('依赖许可证审计', () => {
  // 钉住全宽松时通过
  it('全是宽松许可证就通过', () => {
    const report = audit([{ name: 'a', version: '1.0.0', license: 'MIT', path: 'C:\\n\\a' }], {});
    expect(report.ok).toBe(true);
    expect(report.permissive).toBe(1);
  });

  // 钉住 GPL 一定失败
  it('出现 GPL 就失败', () => {
    const report = audit([{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only', path: 'C:\\n\\bad' }], {});
    expect(report.ok).toBe(false);
    expect(report.denied).toEqual([{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only' }]);
  });

  // 钉住 deny 不能靠白名单放行：真有 GPL 就得换依赖，不是写一行字就算了
  it('白名单救不了 GPL', () => {
    const report = audit(
      [{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only', path: 'C:\\n\\bad' }],
      { 'bad@2.0.0': { license: 'GPL-3.0-only', ...ENTRY } },
    );
    expect(report.ok).toBe(false);
  });

  // 钉住 license 缺失不能当通过
  it('license 缺失算要人确认', () => {
    const report = audit([{ name: 'x', version: '1.0.0', path: 'C:\\n\\x' }], {});
    expect(report.ok).toBe(false);
    expect(report.needsReview.map((p) => p.name)).toEqual(['x']);
  });

  // 钉住白名单确认过的 LGPL 能过（sharp 的真实情形）
  it('白名单确认过的 LGPL 放过', () => {
    const pkg = { name: '@img/sharp-win32-x64', version: '0.35.6', license: 'Apache-2.0 AND LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { '@img/sharp-win32-x64@0.35.6': { license: pkg.license, ...ENTRY } });
    expect(report.ok).toBe(true);
    expect(report.allowed).toBe(1);
  });

  // 钉住版本一变就要重新确认：升级可能换了许可证
  it('白名单按名字加版本匹配，版本变了要重新确认', () => {
    const pkg = { name: 's', version: '0.36.0', license: 'LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { 's@0.35.6': { license: 'LGPL-3.0-or-later', ...ENTRY } });
    expect(report.ok).toBe(false);
  });

  // 钉住白名单里记的许可证和实际不一致时失效，别让旧确认盖住新情况
  it('白名单记的许可证和实际不一致时失效', () => {
    const pkg = { name: 's', version: '1.0.0', license: 'LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { 's@1.0.0': { license: 'MIT', ...ENTRY } });
    expect(report.ok).toBe(false);
  });

  // 钉住没装的跨平台可选包不算失败，但要被列出来，别悄悄消失
  it('没装的包记为未安装且不算失败', () => {
    const report = audit([{ name: '@embedpdf/engine-runtime-darwin-x64', version: 'None' }], {});
    expect(report.ok).toBe(true);
    expect(report.notInstalled).toEqual(['@embedpdf/engine-runtime-darwin-x64']);
  });
});
```

- [ ] **Step 6: 跑测试，确认失败**

运行：`npx vitest run tools/licenses/audit.test.ts`
预期：报错，找不到 `./audit.ts`。

- [ ] **Step 7: 写 `tools/licenses/audit.ts`**

```ts
import { classify } from './classify.ts';

export interface AuditedPkg {
  name: string;
  version: string;
  license?: string;
  /** npm ls --long 给的安装路径。没有就表示这个包在本平台没装，不会进安装包。 */
  path?: string;
}

export interface AllowEntry {
  license: string;
  reason: string;
  confirmedBy: string;
  date: string;
}

export interface Report {
  ok: boolean;
  denied: { name: string; version: string; license: string }[];
  needsReview: { name: string; version: string; license: string }[];
  notInstalled: string[];
  allowed: number;
  permissive: number;
}

export function audit(pkgs: readonly AuditedPkg[], allowlist: Readonly<Record<string, AllowEntry>>): Report {
  const report: Report = { ok: true, denied: [], needsReview: [], notInstalled: [], allowed: 0, permissive: 0 };

  for (const pkg of pkgs) {
    if (pkg.path === undefined) {
      report.notInstalled.push(pkg.name);
      continue;
    }
    const license = pkg.license ?? '';
    const verdict = classify(pkg.license);
    if (verdict === 'permissive') {
      report.permissive++;
      continue;
    }
    if (verdict === 'deny') {
      // 强 copyleft 不收白名单：真要用就得换依赖
      report.denied.push({ name: pkg.name, version: pkg.version, license });
      continue;
    }
    const entry = allowlist[`${pkg.name}@${pkg.version}`];
    if (entry !== undefined && entry.license === license) {
      report.allowed++;
      continue;
    }
    report.needsReview.push({ name: pkg.name, version: pkg.version, license });
  }

  report.ok = report.denied.length === 0 && report.needsReview.length === 0;
  return report;
}
```

- [ ] **Step 8: 跑测试，确认通过**

运行：`npx vitest run tools/licenses/audit.test.ts`
预期：8 passed。

- [ ] **Step 9: 写 `tools/licenses/check.ts`（入口）**

```ts
// 许可证闸门。打包前跑：生产依赖里出现 GPL / AGPL 就直接失败（设计 §2）。
// 用 node 直接跑 .ts，所以相对导入都带 .ts 后缀。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, type AllowEntry, type AuditedPkg } from './audit.ts';

interface LsNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, LsNode>;
}

/** npm ls 的树是嵌套的，同一个包可能出现多次，按 name@version 去重。 */
function flatten(root: LsNode): AuditedPkg[] {
  const seen = new Map<string, AuditedPkg>();
  const walk = (node: LsNode): void => {
    for (const [name, info] of Object.entries(node.dependencies ?? {})) {
      const version = info.version ?? 'None';
      const key = `${name}@${version}`;
      if (!seen.has(key)) {
        seen.set(key, { name, version, path: info.path, license: licenseOf(info.path) });
      }
      walk(info);
    }
  };
  walk(root);
  return [...seen.values()];
}

/**
 * 从包自己的 package.json 读 license。
 * ⚠️ 别用 npm ls 自己给的 license 字段：实测 103 个生产依赖里只有 57 个有，剩下的是空。
 */
function licenseOf(path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  try {
    const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as {
      license?: string | { type?: string };
      licenses?: { type?: string }[];
    };
    if (typeof pkg.license === 'string') return pkg.license;
    if (typeof pkg.license?.type === 'string') return pkg.license.type; // 很老的包这么写
    const legacy = pkg.licenses?.map((l) => l.type).filter((t): t is string => typeof t === 'string');
    return legacy !== undefined && legacy.length > 0 ? legacy.join(' OR ') : undefined;
  } catch {
    return undefined;
  }
}

const tree = JSON.parse(
  execFileSync('npm', ['ls', '--omit=dev', '--json', '--all', '--long'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: true,
  }),
) as LsNode;

const allowlist = JSON.parse(
  readFileSync(join(import.meta.dirname, 'allowlist.json'), 'utf8'),
) as Record<string, AllowEntry>;

const report = audit(flatten(tree), allowlist);

console.log(`宽松 ${report.permissive} 个，白名单确认 ${report.allowed} 个，本平台未安装 ${report.notInstalled.length} 个`);
for (const p of report.denied) console.error(`拒绝  ${p.name}@${p.version}  ${p.license}  —— GPL / AGPL 不可用，请更换依赖`);
for (const p of report.needsReview) {
  console.error(`待确认 ${p.name}@${p.version}  ${p.license || '(没有 license 字段)'}`);
}
if (!report.ok) {
  console.error('\n许可证闸门未通过。确认无误的条目加进 tools/licenses/allowlist.json，格式：');
  console.error('  "包名@版本": { "license": "实际许可证串", "reason": "为什么可以用、有什么义务", "confirmedBy": "谁", "date": "YYYY-MM-DD" }');
  process.exit(1);
}
console.log('许可证闸门通过');
```

- [ ] **Step 10: 写空白名单 `tools/licenses/allowlist.json`**

```json
{}
```

- [ ] **Step 11: 加脚本并跑一次，看它拦下什么**

`package.json` 的 scripts 里加：

```json
    "licenses": "node tools/licenses/check.ts",
```

运行：`npm run licenses`
预期：**失败（退出码 1）**，待确认列表里至少包含

```
待确认 @img/sharp-win32-x64@0.35.6  Apache-2.0 AND LGPL-3.0-or-later
待确认 @img/sharp-wasm32@0.35.6  Apache-2.0 AND LGPL-3.0-or-later AND MIT
```

这正是闸门该有的行为。把实际输出里列出的每一条逐个看过，宽松但名字没在表里的（比如某些写
`BSD`、`Apache 2.0` 这类非标准串的）**优先改 `PERMISSIVE` 集合或 `classify` 的规则**，
不要一股脑塞白名单。

- [ ] **Step 12: 把确认过的条目写进白名单**

sharp 这两条按下面写（LGPL 的义务是真实的，理由要写清楚）：

```json
{
  "@img/sharp-win32-x64@0.35.6": {
    "license": "Apache-2.0 AND LGPL-3.0-or-later",
    "reason": "sharp 的 Windows 原生二进制，内含 libvips 及其 LGPL-3.0+ 依赖。以 .node + DLL 动态链接分发，用户可自行替换，符合 LGPL 的要求。义务：THIRD_PARTY_NOTICES 必须列出 LGPL-3.0 全文与 libvips 源码获取途径（见 tools/licenses/supplement.md）。仅 M4 压缩功能使用。",
    "confirmedBy": "nick",
    "date": "2026-12-08"
  },
  "@img/sharp-wasm32@0.35.6": {
    "license": "Apache-2.0 AND LGPL-3.0-or-later AND MIT",
    "reason": "同上，sharp 的 wasm 回退构建。本项目只打 win32-x64，这一份实际不进安装包，但在依赖树里，一并确认。",
    "confirmedBy": "nick",
    "date": "2026-12-08"
  }
}
```

其余待确认条目照同样格式逐条写明理由。

- [ ] **Step 13: 再跑一次，确认通过**

运行：`npm run licenses`
预期：最后一行 `许可证闸门通过`，退出码 0。

- [ ] **Step 14: 验证闸门真的会拦 GPL**

```powershell
npm i --no-audit --no-fund --save-exact gpl-license-test-fixture@1.0.0 2>$null
```

这个包不一定存在。**改用更可靠的做法**：临时在 `node_modules` 里造一个假包并加进 `package.json` 的
dependencies，跑闸门，确认失败，然后撤销。

```powershell
New-Item -ItemType Directory -Force node_modules\fake-gpl-probe | Out-Null
'{ "name": "fake-gpl-probe", "version": "1.0.0", "license": "GPL-3.0-only" }' | Out-File -Encoding utf8 node_modules\fake-gpl-probe\package.json
node -e "const f='package.json';const p=require('./'+f);p.dependencies['fake-gpl-probe']='1.0.0';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
npm run licenses
```

预期：输出含 `拒绝  fake-gpl-probe@1.0.0  GPL-3.0-only`，退出码 1。

撤销：

```powershell
node -e "const f='package.json';const p=require('./'+f);delete p.dependencies['fake-gpl-probe'];require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
Remove-Item -Recurse -Force node_modules\fake-gpl-probe
npm run licenses
```

预期：最后一次输出 `许可证闸门通过`。**这一步就是 spec §9 M1a 验收第 5 条**，把两次输出贴进收尾记录。

- [ ] **Step 15: 提交**

```powershell
git add tools/licenses package.json
git commit -m "feat(m1a): 许可证闸门（GPL/AGPL 直接拒、LGPL 与未知要人确认、白名单按名字加版本匹配）"
```

---

### Task 16: THIRD_PARTY_NOTICES

**Files:**
- Create: `tools/licenses/notices.ts`
- Create: `tools/licenses/supplement.md`
- Modify: `package.json`

- [ ] **Step 1: 写 `tools/licenses/supplement.md`**

```markdown
# 手工补充的许可声明

自动汇总拿不到的部分，打包时会原样附到 THIRD_PARTY_NOTICES 末尾。

## EmbedPDF wasm 里编进的第三方库

`@embedpdf/engine` 的 wasm 产物里静态编入了 PDFium 及其依赖，但它的 npm 包只附了自己的
Apache-2.0 声明（上游 issue：embedpdf/embed-pdf-viewer#1122）。需要补齐的至少有：
PDFium（BSD-3-Clause）、FreeType（FTL / GPL-2.0 双许可，本项目按 FTL）、
libjpeg-turbo（BSD-3-Clause / IJG）、zlib（Zlib）、libpng（PNG-2）、
OpenJPEG（BSD-2-Clause）、Skia 的部分组件（BSD-3-Clause）。

⚠️ 这一节的清单要在每次升级 `@embedpdf/engine` 后重新核对一遍。

## Noto Sans SC（思源黑体 Noto 版）

`@embedpdf/fonts-sc` 提供，SIL Open Font License 1.1。随安装包分发字体文件本身，
OFL 要求保留版权声明与许可证全文，且不得单独售卖字体。

## libvips 及其 LGPL-3.0+ 依赖（随 sharp 分发）

`@img/sharp-win32-x64` 的原生二进制内含 libvips。按 LGPL-3.0-or-later 的要求：

- 以动态库形式分发，用户可自行替换；
- 必须提供 LGPL-3.0 全文；
- 必须给出 libvips 及其 LGPL 依赖的源码获取途径：https://github.com/libvips/libvips 。

M4 的压缩功能才真正用到它。若 M4 改用别的方案，这一节随之删除。

## PaddleOCR 模型（M5 才进安装包）

PP-OCRv6 small 的模型权重，Apache-2.0。M5 落地时补上模型卡与来源链接。
```

- [ ] **Step 2: 写 `tools/licenses/notices.ts`**

```ts
// 生成 THIRD_PARTY_NOTICES：自动汇总生产依赖的许可证全文，再接上手工补充清单。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface LsNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, LsNode>;
}

const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING)(\.|$)/i;

function flatten(root: LsNode): { name: string; version: string; path: string }[] {
  const seen = new Map<string, { name: string; version: string; path: string }>();
  const walk = (node: LsNode): void => {
    for (const [name, info] of Object.entries(node.dependencies ?? {})) {
      if (info.path !== undefined) {
        const key = `${name}@${info.version ?? ''}`;
        if (!seen.has(key)) seen.set(key, { name, version: info.version ?? '', path: info.path });
      }
      walk(info);
    }
  };
  walk(root);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function licenseText(dir: string): string {
  const hit = existsSync(dir) ? readdirSync(dir).find((f) => LICENSE_FILE.test(f)) : undefined;
  if (hit === undefined) return '（这个包没有附许可证文件，许可证见上面一行的 SPDX 标识）';
  return readFileSync(join(dir, hit), 'utf8').trim();
}

function licenseId(dir: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { license?: string };
    return pkg.license ?? '(未声明)';
  } catch {
    return '(未声明)';
  }
}

const tree = JSON.parse(
  execFileSync('npm', ['ls', '--omit=dev', '--json', '--all', '--long'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: true,
  }),
) as LsNode;

const parts = [
  '# 第三方许可声明',
  '',
  '开卷办公（kaijuan-office）本身以 Apache-2.0 发布。下面是随安装包分发的第三方组件及其许可证。',
  `本文件由 \`npm run notices\` 生成于 ${new Date().toISOString().slice(0, 10)}，请勿手工编辑。`,
  '手工维护的部分见 `tools/licenses/supplement.md`。',
  '',
];

for (const pkg of flatten(tree)) {
  parts.push(`## ${pkg.name}@${pkg.version}`, '', `许可证：${licenseId(pkg.path)}`, '', '```', licenseText(pkg.path), '```', '');
}

parts.push('---', '', readFileSync(join(import.meta.dirname, 'supplement.md'), 'utf8').trim(), '');

writeFileSync(join(import.meta.dirname, '../../THIRD_PARTY_NOTICES.md'), parts.join('\n'), 'utf8');
console.log(`THIRD_PARTY_NOTICES.md 已生成，收录 ${flatten(tree).length} 个包`);
```

- [ ] **Step 3: 加脚本并生成**

`package.json` 的 scripts 里加：

```json
    "notices": "node tools/licenses/notices.ts",
```

运行：`npm run notices`
预期：输出 `THIRD_PARTY_NOTICES.md 已生成，收录 N 个包`（N 大约 55–60，等于本平台实际装上的生产依赖数）。
打开文件抽查：末尾能看到手工补充清单那四节。

- [ ] **Step 4: 提交**

```powershell
git add tools/licenses/notices.ts tools/licenses/supplement.md THIRD_PARTY_NOTICES.md package.json
git commit -m "feat(m1a): THIRD_PARTY_NOTICES 生成（自动汇总 + 手工补充 EmbedPDF wasm / 思源黑体 / libvips 的声明）"
```

---

### Task 17: 自动更新

**Files:**
- Create: `src/main/updater.ts`
- Create: `dev-app-update.yml`
- Modify: `src/main/index.ts`
- Modify: `src/main/ipc.ts`

- [ ] **Step 1: 写 `src/main/updater.ts`**

```ts
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdaterStatus } from '../shared/ipc.ts';
import type { Logger } from './logger.ts';

let latest: UpdaterStatus = { kind: 'idle' };

export function currentStatus(): UpdaterStatus {
  return latest;
}

export function initUpdater(send: (status: UpdaterStatus) => void, log: Logger): void {
  const push = (status: UpdaterStatus): void => {
    latest = status;
    send(status);
  };

  // alpha / beta 要靠这个才看得见（spec §6）
  autoUpdater.allowPrerelease = true;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => push({ kind: 'checking' }));
  autoUpdater.on('update-available', (info) => {
    log.info(`发现新版本 ${info.version}`);
    push({ kind: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => push({ kind: 'none' }));
  autoUpdater.on('download-progress', (p) => push({ kind: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    log.info(`新版本 ${info.version} 已下载`);
    push({ kind: 'downloaded', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    // 设计 §8：检查更新失败不弹窗，只记日志，「关于」里显示原因
    log.error('检查更新失败', err);
    push({ kind: 'error', message: err.message });
  });
}

export async function checkForUpdates(log: Logger): Promise<void> {
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    log.error('检查更新抛出异常', err);
  }
}

export function quitAndInstall(): void {
  autoUpdater.quitAndInstall();
}

/** 开发模式下 electron-updater 会拒绝工作，除非有 dev-app-update.yml。 */
export function updaterUsable(): boolean {
  return app.isPackaged || process.env.KAIJUAN_FORCE_UPDATER === '1';
}
```

- [ ] **Step 2: 写 `dev-app-update.yml`**

开发模式下演练更新用。内容和 `electron-builder.yml` 的 `publish` 一致。

```yaml
provider: github
owner: MSBerry
repo: office
```

- [ ] **Step 3: 在 `src/main/ipc.ts` 里接上两个通道**

在 `registerIpc` 里，`CH.jobsRun` 的 handler 之后加：

```ts
  ipcMain.handle(CH.updaterCheck, async (): Promise<void> => {
    if (!updaterUsable()) {
      log.info('开发模式下跳过检查更新（要演练请设 KAIJUAN_FORCE_UPDATER=1）');
      return;
    }
    await checkForUpdates(log);
  });
  ipcMain.on(CH.updaterInstall, () => quitAndInstall());
```

并在文件顶部加导入：

```ts
import { checkForUpdates, quitAndInstall, updaterUsable } from './updater.ts';
```

- [ ] **Step 4: 在 `src/main/index.ts` 里初始化并启动时检查一次**

在 `registerIpc({...})` 之后、`win = createWindow(log)` 之前加：

```ts
    initUpdater(
      (status) => {
        if (win !== undefined && !win.isDestroyed()) win.webContents.send(CH.updaterStatus, status);
      },
      log,
    );
```

在 `win = createWindow(log)` 之后加：

```ts
    // 窗口加载完先把当前状态补推一次：窗口没加载好之前推的那几条会丢，
    // 而「上次检查更新失败」正是要在重载之后还看得见。
    win.webContents.on('did-finish-load', () => {
      win?.webContents.send(CH.updaterStatus, currentStatus());
    });

    // 启动后静默查一次。失败只记日志，不弹窗（设计 §8）。
    if (updaterUsable() && process.env.KAIJUAN_E2E !== '1') {
      void checkForUpdates(log);
    }
```

并补导入：

```ts
import { checkForUpdates, currentStatus, initUpdater, updaterUsable } from './updater.ts';
```

- [ ] **Step 5: typecheck 与单测**

```powershell
npm run typecheck
npm test
```

预期：typecheck 无错，Vitest 全绿。

- [ ] **Step 6: 提交**

```powershell
git add src/main/updater.ts src/main/ipc.ts src/main/index.ts dev-app-update.yml
git commit -m "feat(m1a): electron-updater（allowPrerelease、失败不弹窗只记日志并在界面显示原因）"
```

---

### Task 18: 打包配置与 asar 内 wasm 实测

**Files:**
- Create: `electron-builder.yml`
- Create: `build/pdf.ico`（占位图标，见 Step 2）
- Modify: `package.json`

- [ ] **Step 1: 写 `electron-builder.yml`**

```yaml
appId: com.msberry.kaijuan-office
productName: 开卷办公
directories:
  buildResources: build
  output: release

# 只用排除式规则：一旦写成白名单，生产依赖的 node_modules 就会被漏掉。
files:
  - '!**/.vscode/*'
  - '!src/*'
  - '!spike/*'
  - '!tools/*'
  - '!docs/*'
  - '!tests/*'
  - '!.superpowers/*'
  - '!electron.vite.config.{js,ts,mjs,cjs}'
  - '!playwright.config.ts'
  - '!{tsconfig.node.json,tsconfig.web.json,pytest.ini}'
  - '!{.editorconfig,.gitignore,.npmrc,dev-app-update.yml}'
  - '!**/*.map'

# 回退字体单独放到 resources/fonts/：任务进程和渲染进程都按 KAIJUAN_FONT_DIR 找它。
extraResources:
  - from: node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf
    to: fonts/NotoSansHans-Regular.otf
  - from: THIRD_PARTY_NOTICES.md
    to: THIRD_PARTY_NOTICES.md

asar: true

win:
  target:
    - target: nsis
      arch:
        - x64
  executableName: kaijuan-office

nsis:
  oneClick: false
  perMachine: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  createStartMenuShortcut: true
  shortcutName: 开卷办公
  artifactName: ${name}-${version}-setup.${ext}
  uninstallDisplayName: 开卷办公

# 注册 .pdf 关联。Win10 以后程序不能自己设成默认打开方式，
# 要用户在「打开方式」里选一次（设计 §5，界面上要写明）。
fileAssociations:
  - ext: pdf
    name: PDF 文档
    description: PDF 文档
    role: Editor
    icon: build/pdf.ico

publish:
  provider: github
  owner: MSBerry
  repo: office

npmRebuild: false
```

- [ ] **Step 2: 准备图标**

electron-builder 需要 `build/icon.ico`（应用图标）和上面引用的 `build/pdf.ico`（文件关联图标）。
正式图标等有设计稿再换，现在用 Electron 仓库里的 `electron.ico` 当占位，两个文件内容一样。

```powershell
New-Item -ItemType Directory -Force build | Out-Null
$url = 'https://raw.githubusercontent.com/electron/electron/main/shell/browser/resources/win/electron.ico'
Invoke-WebRequest -Uri $url -OutFile build\icon.ico
Copy-Item build\icon.ico build\pdf.ico
Get-ChildItem build\*.ico | Select-Object Name, Length
```

预期：`icon.ico` 和 `pdf.ico` 都存在，各不小于 10 KB。

下载不通（代理没开）时的替代：用任意一张 256×256 的 PNG 转 ico 放进去都行，
electron-builder 只要求 ico 至少含 256×256 一档。**不要跳过这一步**：
缺 `build/icon.ico` 时 electron-builder 会用它自带的默认图标但不报错，
缺 `build/pdf.ico` 时会直接构建失败。

- [ ] **Step 3: 把闸门接进打包流程，加打包脚本**

`package.json` 的 scripts 改成（`build:app` 已有，补 `build` 与 `release`）：

```json
    "build:app": "npm run typecheck && electron-vite build",
    "build": "npm run licenses && npm run notices && npm run build:app && electron-builder --win --publish never",
    "release": "npm run licenses && npm run notices && npm run build:app && electron-builder --win --publish always",
```

口径和 spec §6 一致：`build:app` 只出 `out/`，**`build` 出安装包但不发布**，`release` 才发布。

- [ ] **Step 4: 打包**

运行：`npm run build`
预期：`release/kaijuan-office-0.0.0-setup.exe` 生成（版本号还是 0.0.0，Task 20 再改）。

```powershell
Get-ChildItem release | Select-Object Name, Length
```

- [ ] **Step 5: 装一遍，确认不要管理员权限**

双击 `release/kaijuan-office-0.0.0-setup.exe`。

预期：

- **不弹 UAC 提权窗口**（`perMachine: false` 生效）
- 有安装向导，能改安装目录
- 默认装到 `%LOCALAPPDATA%\Programs\kaijuan-office`
- 桌面和开始菜单出现「开卷办公」快捷方式

弹了 UAC 就回 Step 1 检查 `nsis.perMachine` 是不是漏了或写成了 `true`。**这是 spec §9 M1a 验收第 1 条。**

- [ ] **Step 6: 实测 asar 内的 wasm 与 Worker 能不能加载**

这是 spec §10 列明的未测风险。装好后在装好的目录里跑 smoke：

```powershell
& "$env:LOCALAPPDATA\Programs\kaijuan-office\kaijuan-office.exe" --smoke-job
```

⚠️ 打包后的程序 stdout 不一定能回到 PowerShell。拿不到输出就改用界面上的按钮：
启动程序，点「跑一次任务进程冒烟」，看界面上显示的 JSON。

预期：`{"ok":true,"pageCount":3,...}`。

`ok` 为 `false` 且 `error` 里提到 wasm、`.wasm`、worker 或 `ENOENT` 指向 `app.asar` 里的文件，
说明 **asar 内的 wasm / Worker 加载不了**。按这个顺序处理：

1. 在 `electron-builder.yml` 里加 `asarUnpack`，把引擎的 wasm 和 worker 解出来：

```yaml
asarUnpack:
  - resources/**
  - node_modules/@embedpdf/engine/**
  - node_modules/@embedpdf/engine-runtime-wasm32/**
```

2. 重新 `npm run build`、重装、再跑一次 smoke。
3. 仍然不行就把完整 `error` 贴进收尾记录，并在 spec §10 那一行把风险改成已发生，给出当时采用的做法。

**这是 spec §9 M1a 验收第 7 条。**

- [ ] **Step 7: 验证 `.pdf` 文件关联与单实例**

1. 在资源管理器里右键一个 `.pdf` → 打开方式 → 选择其他应用 → 找到「开卷办公」→ 勾「始终」。
2. 双击那个 PDF。预期：程序启动，界面上「双击 .pdf 或拖进来的文件」显示的正是这个文件的完整路径。
3. **程序保持打开**，再双击另一个 PDF。预期：**不开第二个窗口**，已有窗口被激活，路径更新成新文件。
4. 任务管理器里确认只有一个 `kaijuan-office.exe` 主进程。
5. 打开 `%APPDATA%\kaijuan-office\logs\kaijuan.log`，确认有对应的两行（`启动参数带来 …` 和 `第二实例送来 …`）。

**这是 spec §9 M1a 验收第 2 条。** 任一步不符就记下现象：第 2 步不显示路径查 `pdfPathFromArgv`
和 `did-finish-load` 的时序；第 3 步开了第二个窗口查单实例锁那段是不是被 `app.quit()` 之前的代码绕过了。

- [ ] **Step 8: 提交**

```powershell
git add electron-builder.yml build package.json
git commit -m "feat(m1a): NSIS 打包配置（当前用户安装、可改目录、注册 .pdf 关联）与回退字体随包分发"
```

---

### Task 19: Playwright 冒烟

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/smoke.spec.ts`
- Modify: `package.json`

- [ ] **Step 1: 写 `playwright.config.ts`**

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: false,
  // 单实例锁会把第二个实例顶掉，所以只能一个 worker
  workers: 1,
  reporter: 'list',
});
```

- [ ] **Step 2: 写 `tests/e2e/smoke.spec.ts`**

```ts
// 冒烟只回答一个问题：这个包装起来之后，窗口出得来、自绘的窗口按钮真的在管窗口。
import { _electron as electron, expect, test } from '@playwright/test';

test('启动后窗口出现，自绘的最大化按钮真的在管窗口', async () => {
  const app = await electron.launch({
    args: ['out/main/index.js'],
    // 不让 E2E 去连 GitHub 查更新：离线环境会拖慢并产生无关报错
    env: { ...process.env, KAIJUAN_E2E: '1' },
  });
  const win = await app.firstWindow();

  await expect(win.getByRole('heading', { name: '开卷办公 · M1a 骨架' })).toBeVisible();

  const isMaximized = (): Promise<boolean> =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMaximized() ?? false);

  expect(await isMaximized()).toBe(false);
  await win.getByRole('button', { name: '最大化' }).click();
  await expect.poll(isMaximized, { timeout: 10_000 }).toBe(true);
  await win.getByRole('button', { name: '还原' }).click();
  await expect.poll(isMaximized, { timeout: 10_000 }).toBe(false);

  await app.close();
});

test('版本号读得出来', async () => {
  const app = await electron.launch({ args: ['out/main/index.js'], env: { ...process.env, KAIJUAN_E2E: '1' } });
  const win = await app.firstWindow();
  const version = await app.evaluate(({ app: electronApp }) => electronApp.getVersion());
  await expect(win.getByText(version, { exact: false })).toBeVisible();
  await app.close();
});
```

- [ ] **Step 3: 加脚本**

```json
    "test:e2e": "npm run build:app && playwright test",
```

- [ ] **Step 4: 跑冒烟**

运行：`npm run test:e2e`
预期：2 passed。

找不到 `最大化` 按钮说明 `aria-label` 漏了，回 Task 14 Step 1 核对三个按钮的 `aria-label`。

- [ ] **Step 5: 提交**

```powershell
git add playwright.config.ts tests package.json
git commit -m "test(m1a): Playwright 冒烟（窗口出现、自绘窗口按钮真的在管窗口、版本号读得出来）"
```

---

### Task 20: 真实跳版 alpha.1 → alpha.2

**Files:**
- Modify: `package.json`（版本号）

这一步是 M1a 存在的理由。要在真实的 GitHub Releases 上跑完「检查 → 下载 → 重启生效」。

- [ ] **Step 1: 确认有 GH_TOKEN**

```powershell
if ($env:GH_TOKEN) { "GH_TOKEN 已设置" } else { "GH_TOKEN 没设置" }
```

没设置的话去 GitHub 建一个有 `repo` 权限的 token，然后在当前 PowerShell 里：

```powershell
$env:GH_TOKEN = "<粘贴 token>"
```

⚠️ 别写进任何文件、别提交。

- [ ] **Step 2: 版本号改成 `0.1.0-alpha.1` 并发布**

```powershell
node -e "const f='package.json';const p=require('./'+f);p.version='0.1.0-alpha.1';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
npm run release
```

预期：`release/` 下出现 `kaijuan-office-0.1.0-alpha.1-setup.exe` 和 `latest.yml`，并上传到
MSBerry/office 的 Releases。

- [ ] **Step 3: 在 GitHub 上把这个 Release 标成 pre-release 并写说明**

打开 https://github.com/MSBerry/office/releases ，编辑 `v0.1.0-alpha.1`：

- 勾上 **This is a pre-release**
- 说明里写明：

```markdown
M1a 工程骨架。**这一版还打不开 PDF**，它只用来验证安装、启动与自动更新这条链路。
不要当成可用的 PDF 工具下载。
```

- [ ] **Step 4: 装上 alpha.1**

双击 `release/kaijuan-office-0.1.0-alpha.1-setup.exe` 装好并启动。
界面上「版本」应显示 `0.1.0-alpha.1（预发布）`，下面一行最终会变成 `已是最新版本`。

- [ ] **Step 5: 发 alpha.2**

```powershell
node -e "const f='package.json';const p=require('./'+f);p.version='0.1.0-alpha.2';require('fs').writeFileSync(f,JSON.stringify(p,null,2)+'\n')"
npm run release
```

然后到 GitHub 上同样把 `v0.1.0-alpha.2` 标成 pre-release。

- [ ] **Step 6: 验证跳版**

**保持 alpha.1 装着**，重新启动它（或者点界面上的「检查更新」）。

预期依次看到：

1. `正在检查更新…`
2. `发现新版本 0.1.0-alpha.2，正在下载`
3. `正在下载 NN%`
4. `0.1.0-alpha.2 已下载，重启后生效`

然后退出程序再启动，「版本」显示 `0.1.0-alpha.2（预发布）`。

**这是 spec §9 M1a 验收第 3 条，也是整个 M1a 最重要的一条。** 卡住的话按现象分：

| 现象 | 查什么 |
|---|---|
| 一直 `已是最新版本` | `autoUpdater.allowPrerelease` 是不是漏了；GitHub 上那个 Release 是不是还在 draft（draft 对未认证请求不可见，updater 看不到） |
| `上次检查更新失败：…404` | `publish` 的 owner / repo 写错，或者仓库是私有的 |
| `…ERR_UPDATER_INVALID_SIGNATURE` 之类 | `latest.yml` 和安装包不是同一次构建产出的，重新 `npm run release` |
| 下载完重启没变 | 没真正退出（托盘/后台还活着），用任务管理器确认进程全退了再启动 |

- [ ] **Step 7: 提交版本号**

```powershell
git add package.json
git commit -m "release(m1a): 0.1.0-alpha.2（alpha.1 → alpha.2 真实跳版已验证）"
```

---

### Task 21: 手测清单、收尾与合并

**Files:**
- Create: `docs/pdf/M1A_REPORT.md`
- Modify: `docs/pdf/plans/2026-12-08-m1-shell-reader-design.md`
- Modify: `docs/pdf/plans/2026-12-07-pdf-tool-phase1-design.md`

- [ ] **Step 1: 过一遍手测清单**

逐条做，把结果记下来（用于 Step 2 的报告）：

| # | 测什么 | 预期 |
|---|---|---|
| 1 | 双击标题栏空白处 | 最大化 / 还原来回切 |
| 2 | 把窗口拖到屏幕左边缘 | Windows 贴靠生效，占左半屏 |
| 3 | Win11：鼠标悬停在最大化按钮上 | Snap Layouts 浮层出现。**不出现是已知代价**，记下来，必要时下一版用 `titleBarOverlay` |
| 4 | 系统设置里开「高对比度」主题 | 文字和按钮仍然看得清，没有白底白字 |
| 5 | 在副屏上把窗口摆好，关掉程序，拔掉副屏，再启动 | 窗口出现在主屏中央，不是屏幕外 |
| 6 | 150% / 200% 缩放的高 DPI 屏上启动 | 标题栏高度与按钮不错位、不模糊 |
| 7 | 断网后启动 | **不弹任何窗口**，界面上显示「上次检查更新失败：…」 |
| 8 | 卸载程序 | 开始菜单与桌面快捷方式清除；`%APPDATA%\kaijuan-office` 下的日志与状态按设计保留 |

- [ ] **Step 2: 写 `docs/pdf/M1A_REPORT.md`**

按下面结构写。每个数字都要能从实际输出里找到。

```markdown
# M1a 工程骨架与发布链路 完成报告

> 实测日期：<日期> ｜ 机型：<CPU>，<内存> ｜ <Windows 版本> ｜ Node <版本> ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.1.0-alpha.2-setup.exe`（<字节数>），
> 发布于 https://github.com/MSBerry/office/releases/tag/v0.1.0-alpha.2

## 验收逐条

| # | 验收项（spec §9） | 结果 | 证据 |
|---|---|---|---|
| 1 | 装到当前用户目录，不要管理员权限 | | 安装目录、是否弹 UAC |
| 2 | 双击 .pdf 路径正确；已开着时不另开进程 | | 界面显示的路径、日志里那两行、任务管理器进程数 |
| 3 | alpha.1 → alpha.2 真实跳版 | | 界面上依次出现的四条状态文字 |
| 4 | utilityProcess 里 EmbedPDF wasm 渲染第 1 页 | | `npm run m1:child` 的那行 JSON |
| 5 | 塞一个 GPL 依赖 → 打包失败；去掉 → 成功 | | 两次 `npm run licenses` 的输出 |
| 6 | typecheck / Vitest / Playwright 全绿 | | 三条命令的输出尾部 |
| 7 | asar 内 wasm / Worker 可加载 | | 装好后跑 smoke 的结果；是否用了 asarUnpack |

## 手测清单结果

（Task 21 Step 1 那八条，逐条写结果）

## 环境问题与绕过

（遇到的坑，照 M0 报告的写法）

## 对后续里程碑的影响

- M1b 开工前先做 spec §4.2 的多文档内存 spike。
- （asar 如果用了 asarUnpack，写明哪几个路径，M1b 加 EmbedPDF 的更多包时要一并考虑）
```

- [ ] **Step 3: 按实际结果更新两份文档**

- `2026-12-08-m1-shell-reader-design.md` §10 风险表：把「asar 内 wasm / Worker 能否加载未测」
  改成实测结论；frameless 那一行补上 Snap Layouts 和高对比度的实测结果。
- `2026-12-07-pdf-tool-phase1-design.md` §10 里程碑表：M1a 那一行后面补
  「**<日期> 完成**，见 `docs/pdf/M1A_REPORT.md`」。

- [ ] **Step 4: 跑全部测试**

```powershell
npm run typecheck
npm test
npm run test:py
npm run test:e2e
npm run licenses
```

预期：typecheck 无错；Vitest **64 passed**（47 + classify 9 + audit 8）；pytest 44 passed；
Playwright 2 passed；闸门通过。

- [ ] **Step 5: 提交报告与文档更新**

```powershell
git add docs/pdf/M1A_REPORT.md docs/pdf/plans/2026-12-08-m1-shell-reader-design.md docs/pdf/plans/2026-12-07-pdf-tool-phase1-design.md
git commit -m "docs(m1a): M1a 完成报告与实测结论回填（asar / frameless 两处风险定论）"
```

- [ ] **Step 6: 合进 main 并推送，删本地分支**

```powershell
git checkout main
git merge --no-ff m1a-scaffold -m "merge(m1a): M1a 工程骨架与发布链路并入 main"
git -c http.proxy= -c https.proxy= push origin main
git rev-list --count main..m1a-scaffold
git branch -d m1a-scaffold
```

预期：`rev-list` 输出 `0`，然后分支删除成功。

---

## 完成标准

- [ ] spec §9 的 M1a 七条验收全部有实测记录，写进 `docs/pdf/M1A_REPORT.md`。
- [ ] `alpha.1 → alpha.2` 在真实 GitHub Releases 上跳成功。
- [ ] 真实 `utilityProcess` 里 EmbedPDF wasm 渲染第 1 页成功（M0 第 6 项遗留结清）。
- [ ] 许可证闸门能拦 GPL；sharp 的 LGPL 情形已在 `allowlist.json` 里记明理由与义务。
- [ ] `THIRD_PARTY_NOTICES.md` 已生成，含 EmbedPDF wasm / 思源黑体 / libvips 的手工补充。
- [ ] typecheck、Vitest、pytest、Playwright 全绿。
- [ ] 手测清单八条全部过一遍，不通过的写明现象与处理。
- [ ] main 已推送，`m1a-scaffold` 本地分支已删除。
