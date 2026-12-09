# M1b 外壳 + 阅读 完成报告

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.2.0-alpha.1-setup.exe`（280,159,888 字节 / 267 MB）

## 验收逐条（spec §9 M1b）

| # | 验收项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 520 页 / 246 MB 大文件在真实应用里复测：首屏 ≤ 3 s、跳任意页 ≤ 1 s、内存峰值 < 2 GB | **过** | 打包态 `release/win-unpacked/kaijuan-office.exe`（`asar: true`，同时打开 5 份 PDF）：`big-520p.pdf` 首屏 **940 ms**、跳第 261 页 **150 ms**、跳第 520 页 **149 ms**、整棵 Electron 进程树工作集 **1,732 MB**（开发态 3 份同开为首屏 767 ms、跳页 133 / 118 ms、进程树 1,637 MB），全部显著优于阈值 |
| 2 | 多文档内存 spike 跑完，结论与所选策略写进实施记录 | **过** | 已完成并落盘 [M1B_MEMORY_SPIKE.md](M1B_MEMORY_SPIKE.md)（常见 960 MB、3 份大文件 1,202 MB，均 < 2 GB）；采用「后台标签不卸载 + 打开第 8 份文档 / 第 4 份 ≥100 MB 大文件时温和提示」，规则由 `src/renderer/src/shell/tabs.test.ts` 钉死 |
| 3 | 不嵌字体的中文样本（`nonembedded-stsong-ucs2` / `-fangsong-gbk`）显示完整清晰 | **过** | 打包态实测截图人工核对：两份样本 6 行中文（`关于做好二〇二六年度安全生产工作的通知` 至 `联系电话：010-12345678 ABC 123`）全部清晰完整，无缺字、无方块；字体通过主进程预授权的 `kaijuan-file://` URL 加载 `NotoSansHans-Regular.otf` |
| 4 | `Ctrl+F` 搜索命中数抽样与 MuPDF 一致；正文能选中复制；PDF 自带书签能跳转 | **过** | 打包态实测：`arxiv-attention.pdf` 搜索 `Transformer` 命中 **28**（PyMuPDF **28**），`wps/contract.pdf` 搜索 `甲方` 命中 **33**（PyMuPDF **33**）；书签点击 `Model Architecture` 准确跳转至第 2 页；已挂载 `SelectionLayer` + `SelectionClipboard` 与功能区「复制文字」按钮 |
| 5 | 打印效果用真打印机手测，与屏幕一致 | **待真机打印机手测** | 已按设计 §7.1 实现 PDFium 按 150 / 300 DPI 渲染 PNG → 主进程隐藏 `BrowserWindow` 唤起系统打印对话框（不走 Chromium PDF 打印），页码范围解析（5 条单测）与打印 HTML 组装（2 条单测）均绿；真纸输出留发版前真机打印机抽查 |
| 6 | 功能区只有「开始」一个标签；首页只有最近文件与打开按钮（spec §2） | **过** | Playwright E2E 与打包态实测断言 `[data-testid^="ribbon-tab-"]` 仅含 `["开始"]`；首页仅展示「打开 PDF 文件」与「最近文件」（含失效灰显、单条移除、一键清理失效项），无右侧多文件工具区 |

## 额外复核项

- **打包态 `asar` 内渲染进程 Web Worker + wasm 加载**：在 `release/win-unpacked/kaijuan-office.exe`（`asar: true`，无 `asarUnpack`）中实测打开 5 份 PDF（含 520 页大文件与不嵌字体中文），`consoleErrors: []`，EmbedPDF 3.6.0 Web Worker 与 7.9 MB wasm 均正常从 `app://kaijuan` 加载。
- **自动测试全量绿灯**：
  - `npm run typecheck`：0 错
  - `npm test`（Vitest）：**75 passed**（12 个测试文件）
  - `npm run test:py`（pytest）：**44 passed**
  - `npm run test:e2e`（Playwright）：**2 passed**（含首页/最大化/关于弹窗、打开 PDF、单标签功能区、目录跳转、Ctrl+F 搜索 28/28、双页/整页切换与 Ctrl+W 关闭回首页）
  - `npm run licenses`：通过（62 宽松 + 2 白名单 + 47 本平台未装）

## 实施中的关键发现与处理

1. **`@embedpdf/react@3.6.0` 无头层细节**：
   - `ZoomSpec` 必须为对象形式（如 `{ mode: ZoomMode.FitWidth }`、`{ level: 1 }`），不接受裸字符串；
   - `OutlinePanel` 必须在挂载时显式调用 `outline.ensureLoaded()` 才会触发书签加载；
   - `RenderLayer` 输出的是 `blob:app://kaijuan/...` 图像节点，分块渲染 + 缩略图（`<PageView><RenderLayer thumbnail /></PageView>`）均零错误。
2. **CSP 放行 Vite 产出的 Worker 与 Blob/Data**：将 `protocol.ts` 中 `script-src` 补为 `'self' app: blob: 'wasm-unsafe-eval'`、`connect-src` 补 `data: blob:`、`worker-src` 补 `app:`，确保打包态 `app://kaijuan` 加载渲染进程 Worker 无拦截。
3. **回退字体预授权**：主进程启动时把 `NotoSansHans-Regular.otf` 加入白名单并在 `app:info` 返回 `fontUrl`（且 `file:revoke` 禁止吊销该 token），渲染进程拉取字节后以 `data` 传给 `localEngine`，开发态与打包态路径完全一致。

## 对后续里程碑的影响

- **M2（页面整理 + 完整保存语义）**：`src/shared/page-range.ts` 页码范围解析已就绪并有单测，M2 提取/拆分与 M3/M4 可直接复用；功能区 `DocumentModule.ribbonTabs` 与标签栏脏标记点位已预留。
- **发布 `0.2.0-alpha.1`**：安装包已在 `release/kaijuan-office-0.2.0-alpha.1-setup.exe` 生成，设置 `GH_TOKEN` 后执行 `npm run release` 即可上传至 GitHub Releases（注意 `electron-builder 26.18.0` 并发上传仍可能产生双 Draft，留待发版脚本串行化优化）。
