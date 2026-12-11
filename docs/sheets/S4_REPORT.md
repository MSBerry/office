# S4 里程碑交付报告：表格打印 + 导出为矢量 PDF + 套件联动

- **版本**：`0.10.0-alpha.1`
- **完成日期**：2026-12-11
- **分支**：`s4-sheets-print-pdf` → 合并至 `main`
- **新增外部依赖**：0 个（复用既有 Electron `webContents.print` / `webContents.printToPDF` 与纯 TypeScript 排版引擎）

---

## 1. 核心交付内容

### 1.1 生产级表格打印与导出 PDF HTML/CSS 排版引擎（`src/sheets-io/print-html.ts`）
- **零外部依赖纯函数**：直接将 Univer `UniverWorkbookData` 转为自包含打印 HTML，不向主进程引入 `@office-kit/xlsx` 体积。
- **纸张、方向与缩放适配**：
  - 支持 `A4` / `A3` / `Letter` 纸张、横向 / 纵向、可调页边距（5 / 10 / 15 mm），精确输出 `@page { size; margin; }`。
  - 支持 **适应一页宽（`fit-width`）**、**整表缩放到一页（`fit-page`）** 与 **实际大小（`actual`）**，通过布局级 `zoom` 缩放避免 Chromium 打印时产生空白尾页。
- **表头重复、合并单元格与隐藏行列安全处理**：
  - 支持 `repeatHeaderRows` 将顶部 N 行放入 `<thead>`（`display: table-header-group`）在每页顶部自动重复，且自动检测并扩展横跨 `<thead>`/`<tbody>` 边界的合并单元格，确保 HTML 表格结构始终合法。
  - 自动跳过隐藏行（`rowData[r].hd === 1`）、隐藏列（`columnData[c].hd === 1`）以及多表打印时的隐藏工作表（`hidden === 1`），并按可见坐标系精准重算合并单元格 `rowspan`/`colspan`。
- **高保真样式与数字格式渲染**：
  - 完整保留字体、字号、加粗/斜体/下划线/删除线、前景色/填充色、4 边 13 种边框线型、对齐、自动换行、竖排文本、网格线开关及可选 A/B/C 与 1/2/3 行列标题。
  - 内置 `formatNumericValue` 支持千分位、人民币/美元/欧元货币（含负数）、百分比小数位、Excel 1900 序列号日期（`yyyy-mm-dd` / `yyyy/mm/dd` / `yyyy年mm月dd日` 等）及常规浮点尾差清理。

### 1.2 主进程真机打印与矢量 PDF 导出通道（`src/main/print.ts` / `src/main/ipc.ts` / `src/preload/index.ts`）
- 新增 IPC 通道：`print:sheet`、`sheets:exportPdf`、`dialog:openSheet`。
- **真机打印（`printSheetWorkbook`）**：通过隐藏沙箱 `BrowserWindow` 等待字体就绪后调起系统打印框，结束后强制销毁隐藏窗口并清理临时目录。
- **导出矢量 PDF（`exportSheetWorkbookToPdf`）**：使用 `webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } })` 输出矢量 PDF（汉字可选中、可检索），通过 `atomicWriteFile` 原子落盘，严格禁止覆盖源文件。
- 隐私合规：日志仅记录文件名、工作表数与输出字节数，绝不记录单元格内容或公式。

### 1.3 打印/导出弹窗与套件联动 UI
- **`src/renderer/src/modules/sheets/PrintExportPdfDialog.tsx`**：
  - 统一承载表格「打印（`Ctrl+P`）」与「导出为矢量 PDF」两种模式。
  - 打开时默认选中当前活动工作表，若该表存在冻结首行则自动预填重复标题行数；导出模式自动填充同目录派生路径（`原名_转PDF.pdf`），支持一键导出。
  - 导出成功后展示结果卡片，提供「**在开卷办公中打开**」一键在同窗口红色 PDF 标签页打开并立刻支持 PDFium `Ctrl+F` 搜索复制，以及「打开所在文件夹」。
- **`SheetsHost.tsx` & `App.tsx`**：
  - 表格顶部快捷栏新增「导出 PDF」「打印」按钮；`Ctrl+P` 在表格标签页自动唤起表格打印设置弹窗。
- **`HomePage.tsx`**：
  - 最近文件区域新增 **`全部 / PDF / 表格`** 分类筛选标签（带实时计数）。
  - 右侧多文件工具区新增「**表格转 PDF**」快捷入口，可直接选择本地 `.xlsx/.csv/.tsv` 经任务进程解析后一步导出矢量 PDF。

---

## 2. 自动化测试与合规验收

| 验收项 | 命令 | 结果 |
|---|---|---|
| 许可证闸门 | `npm run licenses` | **PASS**（73 宽松 + 2 白名单 + 47 本平台未安装，0 拒绝） |
| 第三方许可声明 | `npm run notices` | **PASS**（收录 75 个包 + Univer 1.6.3 补充声明） |
| TypeScript 类型检查 | `npm run typecheck` | **PASS**（node + web 均 0 错误） |
| Vitest 单元 + 集成测试 | `npm test` | **PASS**（**34 文件 / 141 用例全绿**，含新增 8 条 `print-html.test.ts`） |
| Python 校验测试 | `npm run test:py` | **PASS**（44/44 全绿） |
| Playwright Electron E2E | `npx playwright test` | **PASS**（**11/11 全绿**，含阶段一 7 条 PDF + S1/S2/S3 + S4 全链路） |

- **S4 E2E 验证摘要**：真实加载 `styles-matrix.xlsx` → `Ctrl+P` 唤起并取消打印弹窗 → 点击「导出 PDF」生成同目录 `styles-s4_转PDF.pdf`（有效 `%PDF-` 头部、> 5 KB、未修改源表）→ 点击「在开卷办公中打开」在同窗口红标 PDF 标签渲染 1 页 → `Ctrl+F` 精准搜中「`基础平台研发部`」与「`12,580.50`」→ 回首页验证「`全部 / PDF / 表格`」筛选与「表格转 PDF」入口。

---

## 3. 安装包与体积复核

- 产物：`release/kaijuan-office-0.10.0-alpha.1-setup.exe`
- 体积：**281,053,069 字节（268.03 MB）**
  - 较 S3（`0.9.0-alpha.1`，268.01 MB）：**+0.02 MB**
  - 较阶段一（`0.6.0-alpha.1`，264.63 MB）：累计 **+3.40 MB**（远低于阶段二 ≤ 25 MB 预算）
