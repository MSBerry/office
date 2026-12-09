# M1b 外壳 + 阅读 实施计划

> 2026-12-09。上游 spec：[2026-12-08-m1-shell-reader-design.md](2026-12-08-m1-shell-reader-design.md)，
> 多文档内存 spike 结论：[M1B_MEMORY_SPIKE.md](../M1B_MEMORY_SPIKE.md)。
> 目标版本：`0.2.0-alpha.1`（分支：`m1b-shell-reader`）。

## 前置实测结论（已验证）

1. **多文档内存策略**：常见场景（8 份普通 + 1 份 246 MB 大文件）峰值 960 MB、极端场景（3 份 246 MB 大文件）峰值 1,202 MB，均 < 2 GB；关闭文档后 wasm 线性内存基本不回落 OS。**确定采用「后台标签不卸载 + 打开第 8 份文档 / 第 4 份 ≥100 MB 大文件时温和提示」**。
2. **`@embedpdf/react@3.6.0` 真实 API**：
   - 子路径：`runtime`（`<Viewer>` / `<DocumentScope>` / `<DocumentGate>` / `useDocuments` / `useDocument` / `usePageList`）、`stage`（`<Stage>` / `<Scrollbar>` / `useStage` / `useStageState` / `useStageSettings` / `stagePlugin`）、`render`（`<RenderLayer>` / `<RenderLayer thumbnail />` / `useRender` / `renderPlugin`）、`page-view`（`<PageView>`）、`selection`（`<SelectionLayer>` / `<SelectionClipboard>` / `useSelection` / `copySelection` / `selectionPlugin`）、`search`（`<SearchLayer>` / `useSearch` / `useSearchState` / `searchPlugin`）、`outline`（`useOutline` / `useOutlineState` / `outlinePlugin`）、`link`（`<LinkLayer>` / `linkPlugin`）、`interaction`（`interactionPlugin`）、`actions`（`actionsPlugin`）。
   - `localEngine({ runtime: { prefer: 'wasm' }, fallbackFonts: [{ key: 'noto-sc', familyName: 'Noto Sans SC', data }] })` 在渲染进程内由 EmbedPDF 默认 Web Worker 运行。
3. **打包依赖分层**：`@embedpdf/react@3.6.0` 仅在渲染进程由 Vite 打包，放 `devDependencies`（精确版本钉死），避免冗余打入安装包 `node_modules`。

## 实施分步（Task 1–10）

| Task | 内容 | 验证口径 |
|---|---|---|
| **Task 1** | 建 `m1b-shell-reader` 分支，装 `@embedpdf/react@3.6.0`（devDependencies），确认许可证闸门与 `typecheck` 绿 | `npm run licenses`、`npm run typecheck` |
| **Task 2** | 扩展主进程与 IPC：`file:revoke`、`file:authorize` 返回文件大小 `sizeBytes`、`app:fontUrl`（预授权 `NotoSansHans-Regular.otf`）、`app:notices`（读 `THIRD_PARTY_NOTICES.md`）、`print:images`（隐藏窗口调系统打印框）、`preload` 暴露 `webUtils.getPathForFile` 支持拖入文件 | `npm run typecheck` + `protocol` / `authorized-files` 单测 |
| **Task 3** | 纯逻辑工具与单测：标签拖拽重排与去重（`tabs.ts`）、页码范围解析（`page-range.ts`，打印用且后续 M2/M4 复用）、文档提示判定（8 份 / ≥100 MB 大文件） | Vitest 新增单元全绿 |
| **Task 4** | 外壳架构：`DocumentModule` 契约、`shell/store.ts`（zustand，只存外壳状态，不抄文档状态）、无边框 `TitleBar` + 可拖拽重排 `TabBar`、`HomePage`（最近文件 + 打开 + 清理失效项，按 spec §2 不做右侧多文件工具区）、`AboutDialog`（版本 / 更新 / 日志 / 第三方许可声明） | `npm run typecheck` + `npm run build:app` |
| **Task 5** | PDF 引擎与 `<Viewer>` 装配：`modules/pdf/engine.ts`（拉取预授权 `Noto Sans SC` 字节后以 `runtime: { prefer: 'wasm' }` 建单引擎）、`modules/pdf/plugins.ts`（注册 `actions` / `interaction` / `stage` / `render` / `selection` / `search` / `outline` / `link`） | 开发与打包态引擎成功初始化，不嵌字体中文正常显示 |
| **Task 6** | PDF 阅读视图与面板：`PdfDocumentView`（`<DocumentScope>` + `<DocumentGate>` 含密码解锁与损坏错误态 + `<Stage>` 渲染/选区/搜索/链接层 + 滚动条）、自写虚拟化缩略图面板（`ThumbnailsPanel`）、目录书签面板（`OutlinePanel`）、悬浮搜索栏（`SearchBar`，`Ctrl+F`） | 正常打开、翻页、缩放、选中复制、目录跳转、搜索高亮 |
| **Task 7** | 功能区「开始」标签（`Ribbon`）、状态栏（`StatusBar`，直接读 `useStageState` / `useStage`）、全局快捷键（`Ctrl+O` / `Ctrl+F` / `Ctrl+P` / `Ctrl+W` / `Ctrl+±` / `Ctrl+0`）与窗口拖拽打开 `.pdf` | spec §2 单标签偏离 + §4.4 单一数据源核对 |
| **Task 8** | 自写打印模块（`modules/pdf/print.ts` + `PrintDialog`）：支持全部页/页码范围、150/300 DPI、PDFium 逐页渲染 PNG 并经主进程隐藏窗口调起系统打印框，支持取消与进度提示（不走 Chromium PDF 打印） | 渲染与隐藏窗口链路单测/冒烟 |
| **Task 9** | Playwright E2E 扩充与真实样本验收脚本：打开 `big-520p.pdf` 复测首屏 ≤ 3 s / 跳页 ≤ 1 s / 内存 < 2 GB；打开 `nonembedded-stsong-ucs2` / `nonembedded-fangsong-gbk` 截屏核对中文清晰；`arxiv-attention.pdf` 搜索命中数与 MuPDF 对照；打包后复核 `asar` 内渲染进程 Web Worker 加载 | 全部验收指标实测通过 |
| **Task 10** | 写 `docs/pdf/M1B_REPORT.md`、回填设计文档、发 `0.2.0-alpha.1`（并修 `electron-builder` 双草稿问题）、全量测试绿灯后合入 `main` | spec §9 M1b 6 条验收全部落盘 |
