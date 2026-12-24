# 开卷办公 · 阶段三（文字文档）W4 里程碑报告

- **目标版本**：`1.4.0-alpha.1`
- **分支**：`w4-word-print-pdf`（合并至 `main`）
- **日期**：2026-12-23
- **新增外部依赖**：0 个（复用 Chromium 隐藏沙箱窗口 `print()` / `printToPDF()` 与现有许可证栈）

---

## 1. 本期核心交付

1. **生产级文字打印 HTML 排版引擎（`src/word-io/print-html.ts` + `print-html.test.ts`）**
   - 支持纸张（`A4` / `A3` / `Letter`）、方向（纵向 / 横向）、四边页边距钳位（5–60 mm，默认承接 `ast.page`）、页眉/页脚开关与自定义文本，以及 CSS Paged Media 动态页码（`第 counter(page) 页 / 共 counter(pages) 页`）。
   - 完整还原中文公文字体栈、多级标题防孤行分页（`break-after: avoid`）、首行缩进、行距、列表、上下标、表格跨页重复表头（`thead { display: table-header-group; }`）与底纹、内嵌图片防撕裂（`break-inside: avoid`）。
   - 内置 `sanitizeWordBodyHtml` 防御性净化（剥离 `<script>`、`<iframe>`、`<object>`、内联 `on*` 事件与 `javascript:` 协议，保留排版与 `data:image`）。
2. **主进程打印与导出矢量 PDF 管道（`src/main/print.ts` + `src/shared/ipc.ts` + `src/main/ipc.ts` + `src/preload/index.ts`）**
   - 泛化 `withHiddenPrintWindow`，在调起打印或导出 PDF 前等待 `document.fonts.ready` 与全部 `document.images` 解码完成，确保内嵌图片零空白页。
   - 新增 `print:word`（真机打印）、`word:exportPdf`（原子落盘，绝不覆盖源文件）、`dialog:openWord`（支持 `.docx/.md/.txt`）IPC 通道与 preload 桥接。
3. **文字页面设置与导出矢量 PDF 弹窗 + 套件联动（`src/renderer/src/modules/word/WordPrintExportPdfDialog.tsx` + `WordHost.tsx` + `App.tsx`）**
   - 文字工具栏新增「导出 PDF」与「打印」按钮，接入全局 `Ctrl+P` 快捷键。
   - 支持纸张、横纵向、常规/窄/宽页边距预设与四边微调、页眉/页脚与自动页码开关，自动派生同目录 `<文件名>_转PDF.pdf`。
   - 导出完成后直接展示文件体积，提供一键**「在开卷办公中打开」**（在同窗口红色 PDF 标签直接打开，可立刻使用 PDFium 阅读、批注、签章与 `Ctrl+F` 检索中文）及「定位文件」。
4. **首页「文字转 PDF」快捷入口（`src/renderer/src/shell/HomePage.tsx`）**
   - 右侧多文件/转换工具区补全「文字转 PDF」卡片，可直接选择本地 `.docx / .md / .txt` 调起导出 PDF 弹窗；同步更新底部默认程序提示涵盖 `.docx / .md / .txt`。

---

## 2. 自动化验证结果

| 验证项目 | 结果 | 详情 |
|---|---|---|
| 许可证闸门（`npm run licenses`） | **通过** | 宽松 78 个 + 白名单确认 2 个 = 80 个生产包，0 个 GPL/AGPL |
| 第三方许可声明（`npm run notices`） | **通过** | `THIRD_PARTY_NOTICES.md` 已同步收录 80 个包 |
| TypeScript 类型检查 + 编译（`npm run build:app`） | **通过** | `WordHost` 懒加载 chunk `1,093.36 kB` |
| Vitest 单元与集成测试（`npm test`） | **39 / 39 文件通过** | **158 / 158 用例全绿**（含新增 `src/word-io/print-html.test.ts` 4 项单测） |
| Python 测试（`npm run test:py`） | **44 / 44 通过** | 5.30s |
| Playwright 端到端测试（`npx playwright test`） | **16 / 16 通过** | 1.7m 全绿；新增 W4 用例（5.0s）实测 `Ctrl+P` 弹窗 → 导出矢量 PDF → 同窗红标 PDF 标签打开 → PDFium `Ctrl+F` 搜中中文标题与表格金额 `128,500.00` → 首页「文字转 PDF」与分类筛选 |
| Windows x64 安装包（`npm run build`） | **通过** | `release/kaijuan-office-1.4.0-alpha.1-setup.exe`：**268.03 MB**（较 `1.0.0-rc.1` 增量 **-0.01 MB**，远低于 20 MB 预算） |

---

## 3. 下一步计划（W5 阶段三收官 · `2.0.0-rc.1`）

- 100 页 / 6.4 万字长文档解析、往返写出与打印 HTML 性能基准与调优；
- 编写独立 `tools/samples/word/verify_interop.py` 与 `tests/integration/w5-word-interop-perf.test.ts`，用 `zipfile` + XML + `python-docx` + **本机真 WPS 文字（`KWPS.Application`）** 全量验证全部核心样本往返 **0 修复弹窗**；
- 补齐第 17 项三模块收官 E2E（PDF + 表格 + 文字全功能联调 + 关于弹窗许可核对）；
- 全量许可证/声明/体积复核，构建 `kaijuan-office-2.0.0-rc.1-setup.exe`，撰写 `docs/word/W5_REPORT.md` 与 `docs/releases/v2.0.0-rc.1.md`，打 `v2.0.0-rc.1` 标签并推送 `origin`。
