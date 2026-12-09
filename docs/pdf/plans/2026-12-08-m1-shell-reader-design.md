# M1 外壳 + 阅读 设计（spec）

> 2026-12-08 定稿。上游文档：`docs/pdf/plans/2026-12-07-pdf-tool-phase1-design.md`（下称「设计」）、
> `docs/pdf/M0_SPIKE_REPORT.md`（下称「M0 报告」）。
> 本文只定 M1 要做什么、边界在哪、验收怎么核对；逐步实施计划另出。

## 1. M1 拆成两段

设计 §10 的 M1 装了 9 件事（标签栏、首页、功能区、打开、阅读、打印、单实例、文件关联、安装包与自动更新）。
一次做完会让发布链路等到最后才第一次真跑，而那是最容易出错的一段。所以拆成两段，各自发一个预发布版：

| | 内容 | 版本 |
|---|---|---|
| **M1a 工程骨架与发布链路** | 工程、无边框窗口、单实例、文件关联、两个自定义协议与文件授权白名单、任务进程冒烟、安装包、自动更新、许可证闸门、日志、测试骨架 | `0.1.0-alpha.1` → `0.1.0-alpha.2` |
| **M1b 外壳与阅读** | 标签栏、首页、功能区框架、PDF 阅读、打印、状态栏 | `0.2.0-alpha.1` |

M1a 结束时程序能装、能启动、能自己更新，但**还打不开 PDF**——这是故意的：
`alpha.1 → alpha.2` 这一跳就是在真实 GitHub Releases 上验证更新链路，越早越好。

M1a 阶段双击 `.pdf` 的行为：把路径显示在窗口中央、写一行日志，**不解析文件**。
这足以验证文件关联与单实例，又不需要任何阅读能力。

**本文是 M1a 与 M1b 两段的共同 spec，但紧接着要出的实施计划只覆盖 M1a。**
M1b 的计划等 M1a 发版、且 §4.2 的内存 spike 有结论之后再写。

## 2. 对设计文档的两处偏离

| 设计文档写的 | 本文改成 | 为什么 |
|---|---|---|
| 首页右侧是多文件工具（合并 / 图片转 PDF / 批量压缩，§5） | M1b **不做这一区**，等 M4 功能存在时再加 | 这三个功能分属 M2 和 M4。现在摆上去只能是灰按钮，用户点了没反应 |
| PDF 模块功能区有 5 个标签：开始 / 批注 / 页面 / 转换 / 保护（§5） | M1b **只出「开始」一个**，其余随各自里程碑出现 | 同上。四个空标签比没有标签更让人困惑 |

## 3. 技术选型与钉死的版本

许可证全部为 MIT / Apache-2.0，过设计 §2 的闸门。版本不带 `^`，与 M0 的做法一致。

| 用途 | 选型 | 版本 | 许可证 |
|---|---|---|---|
| 桌面外壳 | electron | 45.6.1 | MIT |
| 构建脚手架 | electron-vite | 6.0.0 | MIT |
| 打包 / 发布 | electron-builder | 26.18.0 | MIT |
| 自动更新 | electron-updater | 6.8.11 | MIT |
| 界面 | react / react-dom | 19.3.1 | MIT |
| 类型 | typescript | 7.0.2 | Apache-2.0 |
| 样式 | tailwindcss + @tailwindcss/vite | 4.3.5 | MIT |
| 下拉菜单 / 对话框 / tooltip | radix-ui | 1.8.4 | MIT |
| 外壳状态 | zustand | 5.1.0 | MIT |
| 端到端冒烟 | @playwright/test | 1.65.2 | Apache-2.0 |
| PDF 引擎 | @embedpdf/engine（已在 M0） | 3.6.0 | Apache-2.0 |
| PDF 阅读视图（**M1b 才引入**） | @embedpdf/react | 3.6.0 | Apache-2.0 |
| 中文回退字体（已在 M0） | @embedpdf/fonts-sc | 1.0.0 | OFL-1.1 |

### 阅读层用 EmbedPDF 的无头 React 层

`@embedpdf/react` 3.6.0 用子路径导入，每个特性一个插件，按需注册、其余不进包。
装配形态（3.x，**不要照抄 2.x 文档里的 `createPluginRegistration` + `<EmbedPDF>`**）：

```tsx
<Viewer engine={engine} plugins={[stagePlugin(), renderPlugin(), /* … */]} initialDocuments={[…]}>
  <DocumentGate fallback={…}>
    <Stage>{() => <RenderLayer />}</Stage>
  </DocumentGate>
</Viewer>
```

M1b 要用的子路径：`runtime`（Viewer / DocumentGate）、`stage`（滚动 + 视口 + 缩放 + 平移 + 单双页，
2.x 的 plugin-zoom / scroll / pan / spread 都已并入它）、`render`（分块渲染）、`page-view`、
`selection`、`search`、`outline`、`link`、`interaction`、`commands`、`shell`。

**3.6.0 没有 thumbnail 和 print 子路径**——`plugin-thumbnail`、`plugin-print`、`plugin-zoom`
停在 2.15.1 那条旧线上，没跟到 3.x。所以：

- **缩略图自己写**：用 `render` 小比例渲染 + 自写虚拟列表，`page-view` 用于在 Stage 之外单独画一页。
- **打印自己写**：设计 §7.1 本来就是这个方案（按打印机 DPI 渲染 → 隐藏窗口 → 系统打印框），没有损失。
  ⚠️ 不要改用 Chromium 自带的 PDF 打印，理由见设计 §7.1。

顺带记下三个对后续里程碑有用的：`history`（撤销重做 → M2）、`toolbar` + `@embedpdf/core-ui`
（工具栏按可用宽度收纳溢出项 → 功能区）、`annotation` / `signature` / `redaction`（→ M3）。

EmbedPDF 3.x 仍然年轻：**锁死 3.6.0，升级前先把 M0 的 9 项重跑一遍**。

## 4. 架构

```
主进程 (Node)
  窗口 / 单实例 / 文件关联 / 磁盘读写 / 最近文件 / 自动更新 / 任务调度 / 日志
    │ 类型化 IPC（preload 白名单）              │ utilityProcess
界面进程 (React, sandbox: true)              任务进程
  外壳：标签栏 / 首页 / 功能区 / 状态栏          M1a：冒烟入口
  PDF 模块：<Viewer> + 命令                    M4/M5：ocr / compress / encrypt / merge
    └ Web Worker：PDFium wasm（EmbedPDF 自己起）
```

界面进程开 `contextIsolation`、关 `nodeIntegration`、开 `sandbox`，不碰磁盘（设计 §4）。

### 4.1 PDF 字节不走 IPC，走自定义协议

界面进程不碰磁盘，字节怎么进去？直觉做法是主进程读成 Buffer 用 IPC 发过去，
但 M0 那份 246 MB 的文件会在 IPC 上整份拷贝一次，而 wasm 打开它本身峰值已有 914 MB
（M0 报告第 2 项），叠加很可能顶破 2 GB 这条线。改成主进程用 `protocol.handle` 注册两个协议：

| 协议 | 作用 |
|---|---|
| `app://` | 渲染进程的 HTML / JS / wasm 资源。比 `file://` 好写 CSP，`fetch` wasm 不会被 CORS 拦 |
| `kaijuan-file://<token>` | 已授权的本地文件，handler 返回**流式** `Response`，EmbedPDF 以 `{ kind: 'url' }` 读取 |

安全边界收在授权上：**只有走过 `file:authorize` 的路径才进白名单**，换回一个 token。
渲染进程即使被恶意 PDF 攻破，也拿不到白名单外的文件——比开一个「读任意路径」的 IPC 通道安全得多。

白名单规则（有单测，见 §8）：

- token 是 32 字节随机 hex，**有效期到显式 `revoke`（文档关闭）或进程退出，不是一次性**。
  ⚠️ 早先写的「token 用过即失效」是错的：渲染进程对同一文件会多次取字节（分块渲染、范围请求、
  重新打开），一次性 token 会让文件读到一半就失效。
- 同一路径重复授权复用同一 token，避免表随打开次数无限变长。
- 授权时先解析成绝对真实路径（解符号链接）再入表。
- **token 放在 host 位**（`kaijuan-file://<token>`），URL 的路径段一概不认——这样整类路径穿越
  问题根本不存在。穿越检查只对 `app://` 有意义（它真的按路径取文件）。
- handler 里用 `request.initiatorOrigin` 判来源，只放行渲染进程自己的 origin。
  Electron 文档明确说这个字段不受页面控制，`referrer` 受，所以授权判断必须用前者。

渲染进程的 CSP 必须含 **`wasm-unsafe-eval`**，否则 PDFium wasm 编译不过。这条容易漏，M1a 就配好。

### 4.2 一个 `<Viewer>` 管多个文档

`<Viewer>` 接 `initialDocuments` 数组，hooks 按 `documentId` 作用域。所以标签栏每个标签对应一个
`documentId`，**不要每个标签起一套引擎**。

内存策略不在本文拍死：M0 只测过单份大文件（峰值 914 MB），同时开多份没有数据。
**M1b 开工先做半天 spike**，测两种场景的峰值 RSS：

| 场景 | 为什么测它 |
|---|---|
| **常见场景**：8 份普通文件（`wps/*`、`public/arxiv-attention` 等，各几百 KB～几 MB）+ 1 份 `big-520p.pdf` | 这是用户真会干的事，决定默认策略 |
| **极端场景**：3 份 `big-520p.pdf` | 探底，决定要不要设硬上限 |

判据：

- 常见场景峰值 < 2 GB → 按「后台标签不卸载 + 打开第 8 份时提示」实现，不加复杂度。
- 否则 → 后台标签超过 5 分钟卸载文档，只保留路径、当前页、缩放、视图模式，回切时恢复。
- 极端场景若顶破 2 GB → 对「已打开的大文件份数」设硬上限并在界面上说明原因。

⚠️ 别把判据写成「8 份大文件 < 2 GB」：单份就已 914 MB，8 份必然超，那个判据等于直接否掉简单方案，
测了也没意义。要测的是真实使用形态。spike 的数字和结论写进 M1b 的实施记录。

> **2026-12-09 实测结论（见 `docs/pdf/M1B_MEMORY_SPIKE.md`）**：
> 常见场景（8 份普通文件 + 1 份 `big-520p.pdf`）峰值 **960 MB**（8 份普通文件仅占 233 MB），
> 极端场景（3 份 `big-520p.pdf`）峰值 **1,202 MB**，两者均低于 2 GB（补充压测到第 6 份 246 MB 大文件时达 2,172 MB 才顶破 2 GB）；
> 且关闭文档后 wasm 线性内存基本不归还 OS（1,202 → 1,181 MB）。
> **确定采用简单方案：后台标签不卸载 + 打开第 8 份文档时温和提示**（大文件 ≥ 100 MB 同时开超过 3 份给轻量提示，不设硬阻断）。

### 4.3 外壳不认识 PDF

设计 §4 说「外壳与模块之间只约定一件事」，落成一个契约：

```ts
interface DocumentModule {
  id: 'pdf';
  extensions: ['.pdf'];
  ribbonTabs: RibbonTabSpec[];                   // 标签 → 分组 → 按钮，按钮只绑命令 id
  DocumentView: React.ComponentType<{ docId: string }>;
  statusBarItems?: StatusBarItemSpec[];
}
```

外壳按扩展名派发，对 PDF 的细节一无所知。第一期只有一个模块，不做插件系统（设计 §4）。

### 4.4 状态只存一份

- **外壳状态**（标签列表、最近文件、更新状态）→ zustand。
- **文档状态**（当前页、缩放、视图模式、搜索命中）→ **用 EmbedPDF 插件自己的 store 和 hooks，
  不往 zustand 里抄一份**。状态栏和功能区直接读它的 hooks。

抄两份是这类应用最常见的 bug 来源（状态栏显示第 3 页、文档实际在第 5 页）。这条是硬约定。

### 4.5 目录

```
src/
  main/      index.ts 生命周期·单实例·文件关联 ｜ window.ts 窗口·几何记忆
             protocol.ts 两个协议 ｜ files.ts 打开·授权·最近文件 ｜ updater.ts
             jobs.ts utilityProcess 调度·进度·取消 ｜ logger.ts ｜ ipc.ts 全部 handler 一处看全
  preload/   index.ts  contextBridge 白名单
  shared/    ipc.ts 通道名与请求/响应类型 ｜ jobs.ts 任务协议类型
  renderer/
    index.html          渲染入口必须在这里：electron-vite 的默认约定
    src/main.tsx        挂载 React、套 ErrorBoundary、接住未捕获异常
    src/shell/          App / TitleBar / TabBar / Ribbon / StatusBar / HomePage / ErrorBoundary / store.ts
    src/modules/pdf/    PdfModule.tsx（<Viewer> 装配）｜ plugins.ts（插件注册表）
                        panels/{Thumbnails,Outline}.tsx ｜ commands/*.ts ｜ print.ts
  jobs/      index.ts 任务进程入口（M1a：冒烟 + EmbedPDF 渲染一页）
```

### 4.6 M1a 要建的 IPC 通道

全部在 `src/shared/ipc.ts` 里定义类型，preload 只暴露这些。

| 通道 | 方向 | 作用 |
|---|---|---|
| `window:minimize` / `window:maximizeToggle` / `window:close` | 渲染 → 主 | 自绘窗口按钮 |
| `window:state` | 主 → 渲染 | 最大化状态变化（按钮图标要跟着变） |
| `app:info` | 渲染 → 主 | 版本、是否预发布、用户数据目录、日志目录 |
| `updater:check` / `updater:install` | 渲染 → 主 | 手动检查、下载完成后重启安装 |
| `updater:status` | 主 → 渲染 | checking / available / downloading(进度) / downloaded / error |
| `dialog:openFile` | 渲染 → 主 | 弹原生打开对话框，返回路径 |
| `file:authorize` | 渲染 → 主 | 路径入白名单，返回 `kaijuan-file://<token>` |
| `recent:list` / `recent:remove` | 渲染 → 主 | 最近文件 |
| `log:write` / `log:revealFolder` | 渲染 → 主 | 写日志、打开日志文件夹 |
| `shell:openPath` | 渲染 → 主 | 打开所在文件夹 |
| `jobs:run` | 渲染 → 主 | 派任务（M1a 只有 `smoke` 一种），回进度与结果 |
| `open-file` | 主 → 渲染 | 双击 .pdf 或第二实例送来的路径 |

## 5. 窗口外观

**无边框 + 标签栏兼标题栏**（WPS / Chrome 的做法）：

```
┌───────────────────────────────────────────────────────────┐
│ 🏠首页 │ •合同.pdf │ 论文.pdf            ← 拖动区    — □ ✕ │
├───────────────────────────────────────────────────────────┤
│ 开始 │ 批注 │ 页面 │ 转换 │ 保护         ← 功能区标签      │
├───────────────────────────────────────────────────────────┤
│ [打开][保存] │ 适合宽度 整页 │ 连续 双页 │ [搜索][打印]     │
├──────────┬────────────────────────────────────────────────┤
│ 缩略图   │                                                │
│ ｜目录   │                 文档区                          │
├──────────┴────────────────────────────────────────────────┤
│ 第 3 页 / 共 12 页                            － 100% ＋   │
└───────────────────────────────────────────────────────────┘
```

- `frame: false`，窗口按钮自绘；标签栏那一条同时是拖动区（`-webkit-app-region: drag`），
  按钮与标签本身设 `no-drag`。
- 要自己照顾：双击标题栏最大化 / 还原、Windows 贴靠、Win11 Snap Layouts（右上角悬停）、
  高对比度主题。进 M1a 手测清单（§8）。
- 窗口几何与最大化状态记忆；**保存的坐标落在已拔掉的副屏上时回落到主屏居中**（有单测）。
- **M1a 只做最上面那一条**：拖动区 + 自绘窗口按钮 + 一块显示「双击打开的文件路径」的空白区。
  里面的标签（首页、文档标签）、功能区、左面板、状态栏全部属于 M1b。

## 6. 发布链路

M1 新增的 npm 脚本（M0 的 `samples` / `test:py` / `m0:*` 保留不动）：

| 脚本 | 做什么 |
|---|---|
| `npm run dev` | electron-vite 开发模式（主进程改动自动重启、渲染进程 HMR） |
| `npm run typecheck` | `tsc --noEmit`，三个 tsconfig（main / preload / renderer）都过 |
| `npm test` | Vitest（已有） |
| `npm run test:e2e` | Playwright + Electron 冒烟 |
| `npm run licenses` | 许可证闸门，单独可跑；同时作为打包前置 |
| `npm run notices` | 生成 `THIRD_PARTY_NOTICES` |
| `npm run build:app` | 只跑 typecheck + electron-vite，产物到 `out/`，不出安装包 |
| `npm run build` | 过闸门、生成 notices、构建，出 NSIS 安装包到 `release/`，**不发布** |
| `npm run release` | 打包并发布到 GitHub Releases（需 `GH_TOKEN`） |
| `npm run m1:child` | 真实 `utilityProcess` 里跑 EmbedPDF wasm 渲染一页 |

| 项 | 取值 |
|---|---|
| 安装包 | NSIS、仅 x64、`oneClick: false`（有向导、可改目录）、`perMachine: false`（当前用户，不要 UAC） |
| 文件关联 | `fileAssociations: [{ ext: 'pdf', role: 'Editor' }]`，perUser 安装写 HKCU。Win10 以后要用户自己在「打开方式」里选一次默认程序（设计 §5），界面上要写明 |
| 发布 | `publish: { provider: 'github', owner: 'MSBerry', repo: 'office' }`，本机 `npm run release`（需 `GH_TOKEN`），不搭 CI（设计 §9） |
| 更新 | electron-updater，`allowPrerelease = true`（否则看不到 alpha）；完整性靠 HTTPS + `latest.yml` 的 sha512，安装包不签名（设计 §2） |
| asar | 开。**打包后必须实测 asar 内的 wasm 与 Web Worker 能否加载**，不行就把那几个文件 `asarUnpack` |

### 许可证闸门

读 `npm ls --omit=dev --json` 的生产依赖树，逐包取 license：

- 命中 `GPL*` / `AGPL*` → 退出码 1，打包失败（设计 §2）。
- `LGPL*`、未知、字段缺失 → **同样失败**，提示「需人工确认后加入 `tools/licenses/allowlist.json`」。
  不静默放过：静默放过等于闸门没装。
- 白名单文件逐条写明包名、版本、许可证、确认人、日期和确认理由。

### THIRD_PARTY_NOTICES

脚本汇总依赖许可证，加一份手工补充清单（EmbedPDF wasm 里编进的库——见 embedpdf/embed-pdf-viewer#1122、
Noto Sans SC 的 OFL；M5 再加 PaddleOCR 模型）。「关于」页展示。

## 7. 出错处理与日志

落实设计 §8：

- 可预期失败（文件损坏、文件被占用、磁盘满）→ 一句用户看得懂的话 + 一条出路 + 一行日志。
- **不可预期的不吞**：主进程 `uncaughtException` / `unhandledRejection` 记日志并提示日志位置；
  渲染进程 ErrorBoundary + `window.onerror`；`render-process-gone` → 重载窗口。
- 任务进程崩溃只让该任务失败，删掉半成品，不影响其他任务和已打开的文档。
- **更新检查失败不弹窗**（离线时每次启动都弹会很烦），只记日志，「关于」页显示
  「上次检查更新失败：原因」。
- 日志放用户数据目录 `logs/`，按大小滚动（5 个 × 2 MB）。**文件内容、识别出的文字、密码一律不写**；
  文件路径保留（日志不上传，排查时用得到）。设置里有「打开日志文件夹」。

## 8. 测试

### Vitest 单元（M1a）

挑真能出 bug 的地方，不凑数：

| 测什么 | 钉住的反例 |
|---|---|
| 许可证闸门 | 含 GPL 的假依赖树 → 失败；全宽松 → 通过；license 缺失 → 失败（不能当通过） |
| `kaijuan-file://` 白名单 | 未授权 token → 拒；`revoke` 后 → 拒；同一路径两次授权 → 同一 token；来源 origin 不对 → 拒 |
| `app://` 取资源 | `app://kaijuan/../../secret` 一类穿越 → 403；正常路径 → 200 并带上含 `wasm-unsafe-eval` 的 CSP 头 |
| 许可证分类 | `GPL-3.0` → 拒；`Apache-2.0 AND LGPL-3.0-or-later AND MIT`（sharp 实样）→ 要人确认；`(MIT OR CC0-1.0)` → 过；缺失 → 要人确认 |
| 最近文件 | 去重、失效标记、上限截断 |
| 窗口几何记忆 | 保存的坐标落在已拔掉的副屏上 → 回落主屏居中，不能把窗口开到屏幕外 |

测试名用中文、写口径不写方法名，每条上方一行注释说明钉的是哪个反例（沿用 M0 的约定）。

### Playwright + Electron 冒烟（M1a）

启动 → 窗口出现 → 自绘按钮最大化 / 还原生效 → 关闭。

### 脚本化实测（M1a，留下可重跑的命令）

- `npm run m1:child` —— 真实 `utilityProcess` 里用 EmbedPDF wasm 打开样本、渲染第 1 页。
  **这条结清 M0 第 6 项的遗留待办**（M0 只在 `child_process.fork` 里验过）。
- 打包后实测 asar 内 wasm / Worker 的加载。

### 手测清单（M1a 发版前过一遍）

装到当前用户目录不要管理员权限；双击 .pdf 拉起程序且路径正确；程序已开着时不另开进程；
frameless 窗口的双击最大化、贴靠、Win11 Snap Layouts、高对比度主题；高 DPI 屏真机看。

样本仍走 `KAIJUAN_SAMPLES`，目录不存在就跳过并列出跳过了哪几类（设计 §9）。

## 9. 验收标准

### M1a

1. `npm run build` 出 NSIS 安装包，装到当前用户目录，不要管理员权限。
2. 双击 `.pdf` 拉起程序后，**窗口里显示的路径与日志里那一行都等于被双击的文件**；
   程序已开着时路径出现在已有窗口里，任务管理器里只有一个主进程。
3. **真实跳版**：alpha.1 发到 MSBerry/office 的 Releases（打 pre-release 标记），再发 alpha.2；
   装了 alpha.1 的机器能检查到、下载、重启后变成 alpha.2。
4. `utilityProcess` 里 EmbedPDF wasm 渲染第 1 页成功（结清 M0 第 6 项）。
5. 故意塞一个 GPL 依赖 → 打包失败；去掉 → 成功。
6. `npm run typecheck`、Vitest、Playwright 冒烟全绿。
7. 打包后 asar 内 wasm / Worker 可加载（或已按需 `asarUnpack` 并复测通过）。

### M1b

1. 520 页 / 246 MB 大文件在真实应用里复测 M0 第 2 项的阈值：首屏 ≤ 3 s、跳任意页 ≤ 1 s、内存峰值 < 2 GB。
2. 多文档内存 spike 跑完，结论与所选策略写进实施记录。
3. 不嵌字体的中文样本（`nonembedded-stsong-ucs2` / `-fangsong-gbk`）显示完整清晰——
   回退字体 Noto Sans SC 是必配项（M0 第 9 项）。
4. Ctrl+F 搜索命中数抽样与 MuPDF 一致；正文能选中复制；PDF 自带书签能跳转。
5. 打印效果用真打印机手测，与屏幕一致。
6. 功能区只有「开始」一个标签；首页只有最近文件与打开按钮（§2 的两处偏离）。

## 10. 风险与退路

| 风险 | 现在怎么办 |
|---|---|
| **TypeScript 7.0.2 是 Go 重写的原生版**，还很新 | 钉死版本（M1a 实测通过，注意其已移除 `baseUrl`，`paths` 需以 `./` 开头）。若后续出诡异问题再退回 6.x 最后一版 |
| **asar 内 wasm / Worker 能否加载** | **M1a 已实测通过（2026-12-08）**：`asar: true` 且无需 `asarUnpack`，任务进程内 EmbedPDF wasm 渲染首页耗时 280 ms（字体经 `KAIJUAN_FONT_DIR` 从 `resources/fonts/` 读取）；M1b 引入渲染进程 Web Worker 后再复核一次 |
| frameless 下贴靠、双击最大化、Snap Layouts、高对比度 | M1a 已验自绘按钮最大化/还原与单测几何回落；Win11 Snap Layouts 在 `frame: false` 下不出属已知代价，双击/贴靠/高对比度/高 DPI 留 M1b 外壳联调时一并真机复核，必要时切 `titleBarOverlay` 或退回系统标题栏 |
| 多文档内存（M0 单份已 914 MB） | **M1b 开工 spike 已完成（2026-12-09）**：常见场景 960 MB、3 份大文件 1,202 MB，均 < 2 GB，确定「后台标签不卸载 + 打开第 8 份提示」，详单见 `docs/pdf/M1B_MEMORY_SPIKE.md` |
| EmbedPDF 3.x 年轻，thumbnail / print 没跟到 3.x | 两者自己写；锁死 3.6.0，升级前重跑 M0 的 9 项 |
| 单实例 + 文件关联的参数传递 | 第一次启动走 `process.argv`、后续走 `second-instance`，两条路都要测 |
| EmbedPDF 原生运行时在 Windows 启动失败（M0 已知） | 一律显式 `runtime: { prefer: 'wasm' }`，渲染进程与任务进程都是（M0 报告「环境问题」第 1 条） |

## 11. 要同步更新的设计文档

- **§10 里程碑表**：M1 拆成 M1a / M1b，各自的版本号与内容。
- **§3 技术选型表**：补 electron-vite、Tailwind、radix-ui、zustand、EmbedPDF 无头 React 层，
  并记明「缩略图与打印自己写」的原因（3.6.0 无对应插件）。
- **§4 架构**：补两个自定义协议与文件授权白名单、CSP 的 `wasm-unsafe-eval`、「状态只存一份」。
- **§5 外壳**：注明首页多文件工具区延后到 M4、功能区标签随里程碑出现、窗口为 frameless。

## 12. 不在 M1 范围内

页面整理与完整保存语义（M2）、批注与签名（M3）、转换压缩加密（M4）、OCR（M5）；
多语言与深色主题、多窗口、崩溃上报（设计 §1 已排除）。
M1b 不实现保存——打开的文档是只读的，Ctrl+S 属于 M2。
