# S0 第二期表格模块技术验证报告

> 实测日期：2026-12-10 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1 ｜ Vite 8.4.1 ｜ React 19.3.1 ｜ Tailwind CSS 4.3.5 ｜ Python 3.12（`openpyxl 3.1.5`）｜ WPS 12.1.0（`KET.Application`）

## 结论总览（8 / 8 全部通过）

**路线 A 全部拍板定案，无需切退路**：

- **表格渲染与公式引擎**：**Univer 开源版 `1.6.3`**（Apache-2.0，含核心 + 筛选/排序/查找替换/条件格式/数据验证/超链接/批注/图片共 9 个开源 Preset），与 React 19 + Vite 8 + Tailwind CSS 4 + 现有 Electron 严格 CSP 完美兼容；采用 **「单 Univer 实例 + 多 Workbook Unit 切换」** 架构（相比多实例实测省 138–171 MB 内存）。
- **`.xlsx` 双向读写层**：**`@office-kit/xlsx@0.28.0`（MIT）** 完胜淘汰 `exceljs@4.4.0`。实测 `exceljs` 在含批注+条件格式的标准工作簿上直接崩溃、静默丢弃 WPS 真实图表、引入 137 个传递包与 3 项许可证告警；而 `@office-kit/xlsx` 6/6 全通 `openpyxl` 与真 WPS 复核、**原样保留 WPS 图表**、10 万单元格写出快 2.2 倍、仅 2 个宽松依赖（`fflate` + `saxes`）且 0 许可证告警。
- **CSV / TSV 与 OOXML 探测**：`papaparse@5.7.1`（MIT）+ `iconv-lite@0.7.3`（MIT）+ `fflate@0.8.3`（MIT），中文 GB18030/UTF-8 BOM/TSV 100% 零乱码，图表/透视表/宏/切片器/加密/损坏 13/13 精准探测且 0 误报。
- **打印与导出 PDF**：`@office-kit/xlsx` + `builtinFormatCode` → 精确 HTML/CSS → Electron 隐藏窗口 `webContents.printToPDF()`，532 ms 输出 61.3 KB 矢量 PDF，经本应用自有 PDFium wasm 复核中文与货币/百分比格式 100% 可选可搜。

---

## 样本语料清单

通过 [build_sheets_samples.py](file:///f:/workSpace/kaijuan-office/tools/samples/sheets/build_sheets_samples.py) 在 `F:\tmp\kaijuan-samples\sheets` 生成 **18 份样本**（样本不入仓）：

- **脚本生成（`openpyxl`）**：`styles-matrix.xlsx`（6.8 KB，全样式/合并/冻结/隐藏页/货币/百分比/日期/中文换行）、`formulas-suite.xlsx`（6.3 KB，9 组跨表/查找/统计/逻辑/文本公式 + 标准答案 `formulas-suite.expected.json`）、`advanced-features.xlsx`（7.9 KB，筛选/3 种条件格式/2 种数据验证/超链接/批注）、`big-100k-formulas.xlsx`（558 KB，5,000 行 × 20 列 = 10 万单元格 + 2 万活公式）。
- **本机 WPS 表格导出（`KET.Application`）**：`wps-finance.xlsx`（11.7 KB，双表中文报销明细 + `SUMIFS`）、`wps-chart.xlsx`（15.0 KB，真实 WPS 图表）、`wps-encrypted.xlsx`（17.9 KB，真实 WPS 密码加密 OLE2 容器）。
- **CSV / TSV**：`gbk-sales.csv`（GB18030 无 BOM，含生僻字 `镕、喆、堃`、逗号引号与单元格换行）、`utf8-bom-sales.csv`、`utf8-nobom-sales.csv`、`tab-separated.tsv`。
- **边界/负例**：`with-chart.xlsx`、`with-pivot.xlsx`、`with-macro.xlsm`、`with-slicer.xlsx`、`encrypted.xlsx`、`corrupt.xlsx`。

---

## 8 项验证逐项实测数据

| # | 验证项 | 过关标准 | 实测结果 | 判定 |
|---|---|---|---|---|
| **1** | **Univer 与读写层许可证全量审计** | 0 个 GPL/AGPL，无闭源包混入 | 纳入全部 10 个 `@univerjs/*@1.6.3` + `@office-kit/xlsx@0.28.0` + `fflate@0.8.3` + `papaparse@5.7.1` + `iconv-lite@0.7.3`（淘汰 `exceljs` + `jszip` 后卸除 137 个冗余传递包），`npm run licenses` 输出：**宽松 216 个，白名单确认 2 个，本平台未安装 47 个——0 拒绝、0 新增白名单，一次通过** | **过** |
| **2** | **React 19 + Vite 8 + Tailwind 4 + Electron CSP 真实挂载与体积** | 无 StrictMode/CSP 报错、无样式塌陷、安装包增量 ≤ 25 MB | [spike/s0/electron-spike](file:///f:/workSpace/kaijuan-office/spike/s0/electron-spike/main.mjs) 在生产同款 `app://` + 严格 CSP 下以 React 19 `<StrictMode>` + `@import "tailwindcss"` 完整挂载全部 9 个 Univer 中文 Preset：`cspViolations=[]`、`consoleErrors=[]`、`errors=[]`、主网格画布实测 `1264 × 594` px；Vite 8 构建耗时 4.62 s，主 JS 7.79 MB（**gzip 1.94 MB**）+ CSS 142 KB（**gzip 21.9 KB**），预计 NSIS 增量约 **3 MB**（远低于 25 MB 上限） | **过** |
| **3** | **10 万单元格（含 2 万公式）性能与多标签实例策略** | 解析 ≤ 3 s、首屏/计算 ≤ 2 s、对比单/多实例内存定案 | `big-100k-formulas.xlsx` 实测：`@office-kit/xlsx → IWorkbookData` 解析 **1,054 ms**、Univer `createWorkbook` **98 ms**、2 万公式全量算完 **1,591 ms**（总金额 `11,519,625.00`）、单单元格修改 `B2=999` 增量重算 **565 ms**（新总金额 `11,534,764.20`，分毫不差）。<br>**多标签内存对比（3 份 10 万单元格大表）**：基线 204 MB 渲染 / 638 MB 总计；1 份大表 471 MB / 1,059 MB；**单 Univer 多 Unit（3 份大表）= 544 MB 渲染 / 1,165 MB 总计**（每增一份仅 +36.5 MB）；**3 个独立 Univer 实例 = 682 MB 渲染 / 1,336 MB 总计**（多耗 **138–171 MB**）。**定案：采用单 Univer 实例 + 多 Unit 切换** | **过** |
| **4** | **`.xlsx` 底层读写库对比选型** | 真实 WPS + `openpyxl` 零修复弹窗往返 | 详见下表对比：**`@office-kit/xlsx@0.28.0` 6/6 全通** `openpyxl` 与本机 WPS 实开，完整保留筛选/条件格式/数据验证/批注与真实 WPS 图表（`charts=1`）；`exceljs@4.4.0` 在 `advanced-features.xlsx` 崩溃且静默丢失 WPS 图表（`charts=0`），**正式淘汰 `exceljs`** | **过** |
| **5** | **公式往返与缓存值一致性** | `openpyxl` 双模式（`data_only=False/True`）100% 匹配 | [verify_formulas_openpyxl.py](file:///f:/workSpace/kaijuan-office/spike/s0/verify_formulas_openpyxl.py) 实测 **9 / 9（100%）通过**：`SUM`、`AVERAGE`、`SUMIFS`、`COUNTIFS`、`VLOOKUP`、`INDEX+MATCH`、`IFERROR`、`TEXT(DATE(...))`、`LEN` 及跨表 `'明细'!E2:E11` 公式串与缓存计算值全部精确一致 | **过** |
| **6** | **中文字体列宽换算与中文 CSV 编码** | GB18030/UTF-8 BOM 零乱码、双向一致 | [bench_xlsx_and_io.ts](file:///f:/workSpace/kaijuan-office/spike/s0/bench_xlsx_and_io.ts) 实测 **4 / 4（100%）通过**：无 BOM GB18030、UTF-8 BOM、UTF-8 无 BOM、TSV 全部自动识别正确，含生僻字 `镕、喆、堃`、引号内逗号与跨行单元格 0 乱码且往返逐字段一致；列宽换算 `Math.max(24, Math.round(chars * 7.8 + 12))` 作为 S1/S2 基准系数 | **过** |
| **7** | **未支持 OOXML 特性精准探测** | 5 类特殊样本 100% 检出、普通文件 0 误报 | 基于 `fflate` 直接扫描 ZIP 结构与 OLE2 魔数，实测 **13 / 13（100%）通过**：精准检出图表（`openpyxl` + 真 WPS）、数据透视表、VBA 宏（`.xlsm`）、切片器、加密保护（合成 + 真 WPS `wps-encrypted.xlsx`）、损坏文件，5 份普通工作簿（含真 WPS 财务表）**0 误报** | **过** |
| **8** | **打印与导出 PDF 排版还原度** | 矢量中文可选可搜、格式不丢、无乱码 | [print_html.ts](file:///f:/workSpace/kaijuan-office/spike/s0/print_html.ts) + Electron 隐藏窗口 `printToPDF` 耗时 **532 ms** 输出 **61.3 KB** 1 页横向 A4 PDF；经本应用自有 `@embedpdf/engine`（PDFium wasm）[verify_print_pdf.ts](file:///f:/workSpace/kaijuan-office/spike/s0/verify_print_pdf.ts) 复核：`pageCount=1`、`extractedChars=332`、`missingKeywords=[]`（`开卷办公`、`基础平台研发部`、`¥12,580.50`、`18.65%`、`合计金额` 全部精准提取） | **过** |

---

## S0 #4 `.xlsx` 底层库实测对比明细

| 样本 | 原大小 | `exceljs@4.4.0` 读 / 写 | `exceljs` 结果（`openpyxl` + 真 WPS） | `@office-kit/xlsx@0.28.0` 读 / 写 | `@office-kit/xlsx` 结果（`openpyxl` + 真 WPS） |
|---|---:|---:|---|---:|---|
| `styles-matrix.xlsx` | 7 KB | 33 / 26 ms | 通过 | 32 / 18 ms | 通过（合并/冻结/隐藏页完整） |
| `formulas-suite.xlsx` | 6 KB | 16 / 6 ms | 通过 | 13 / 5 ms | 通过 |
| `advanced-features.xlsx` | 8 KB | — | **崩溃**（`Cannot read properties of undefined (reading 'comments')`） | 18 / 6 ms | **通过**（筛选/条件格式/数据验证/批注完整，WPS 零告警） |
| `big-100k-formulas.xlsx` | 545 KB | 392 / 581 ms | 通过 | 1,762 / **260 ms** | **通过**（写出快 2.2 倍，100,020 非空格 + 20,000 公式零丢失） |
| `wps-finance.xlsx` | 11 KB | 55 / 6 ms | 通过 | 17 / 12 ms | **通过**（真 WPS 复开正常） |
| `wps-chart.xlsx` | 15 KB | 14 / 7 ms | **静默丢失图表**（`zipCharts=0`, WPS `charts=0`） | 17 / 9 ms | **完整保留图表**（`zipCharts=1`, WPS `charts=1`） |

---

## S0 踩坑记录与 S1–S5 工程备忘

1. **`@office-kit/xlsx` 工作表名字段为 `ws.title`**（对齐 `openpyxl`，不是 `ws.name`），且 `makeFormula(formula, { cachedValue })` 第二个参数为选项对象而非位置参数。
2. **Excel 内置数字格式 ID（0–49，如 `10 = 0.00%`）不在 `wb.styles.numFmts` 自定义表中**：S2 样式映射和 S4 打印排版必须结合 `@office-kit/xlsx/styles` 的 `builtinFormatCode(numFmtId)` 一起解析。
3. **Electron 隐藏打印窗口销毁防退出**：若在无可见窗口时销毁隐藏 `BrowserWindow` 会触发 `window-all-closed`，生产主进程已有主窗口驻留不受影响，测试脚本需监听 `window-all-closed`。
4. **打包体积控制**：Univer 全部 9 个 Preset 仅在渲染进程由 Vite 打包进 `out/renderer/`，应放在 `devDependencies`（与 `react`、`@embedpdf/react` 一致），避免 `electron-builder` 将原始 `node_modules/@univerjs/**` 重复塞进 `app.asar`；同时在 S1 扩展 `tools/licenses/notices.ts` 显式收录 Univer 1.6.3 的 Apache-2.0 声明。
5. **Univer 多语言断词 chunk**：构建时 `@univerjs/docs` 会带出 ~70 个欧洲语种断词懒加载 chunk（合计 gzip ~800 KB，总计仍仅 ~2.8 MB），属于按需动态加载，不影响首屏加载速度，可暂不手工裁剪以保上游升级无侵入。
