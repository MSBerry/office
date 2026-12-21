# 开卷办公 第三期 W0 技术验证报告（文字文档模块）

- **验证日期**：2026-12-21
- **环境**：Windows 11 x64 · Node.js v24.14.0 · Electron 45.6.1 · React 19.3.1 · Vite 8.4.1 · Python 3.12 (`python-docx` + 本机真 WPS 文字 `KWPS.Application`)
- **结论**：**8/8 项硬指标全部通过**，正式锁定第三期技术栈与精确依赖版本：
  - **文字编辑器**：**路线 A — Tiptap + ProseMirror `3.35.3`（MIT）**（淘汰路线 B Univer Docs 1.6.3）
  - **`.docx` 读取**：自研 `fflate@0.8.3`（MIT）+ `saxes@6.0.0`（ISC）流式 SAX 解析为 `KaijuanDocAst`
  - **`.docx` 写出**：**`docx@9.18.0`（MIT）**
  - **`.txt` / `.md` 编码**：复用 `iconv-lite@0.7.3`（MIT）
  - **打印与导出矢量 PDF**：`doc-print-html.ts` + Electron 沙箱 `webContents.print()` / `webContents.printToPDF()`

---

## 1. 样本语料清单（`F:\tmp\kaijuan-samples\word\`，由 `tools/samples/word/build_word_samples.py` 生成）

共生成 **16 份** 真实与边界样本（不入 Git 仓库）：
- **本机真 WPS 文字（`KWPS.Application` COM）导出 3 份**：`wps-official-doc.docx`（红头中文公文）、`wps-contract.docx`（含签章表中文合同）、`wps-encrypted.docx`（真 WPS 密码加密 OLE2 文档）。
- **`python-docx` 生成 2 份**：`styles-matrix.docx`（H1–H2、宋体/微软雅黑/黑体、小四/四号、加粗/斜体/下划线/删除线/着色/高亮、首行缩进 24pt、1.5× 行距、无序/有序列表、合并单元格表头与底纹表格、内嵌 PNG 图片、外部超链接、页眉页脚）、`long-100p.docx`（100 章 / 501 段 / **64,605 汉字** + **20 张 5×4 嵌入表**）。
- **边界与未支持 OOXML 特性 8 份**：`corrupt.docx`、`encrypted.docx`、`with-track-changes.docx`、`with-comments.docx`、`with-omml-math.docx`、`with-smartart.docx`、`with-textbox.docx`、`with-macro.docm`。
- **文本与 Markdown 3 份**：`gbk-notice.txt`（GB18030 无 BOM，含生僻字 `镕、喆、堃`）、`utf8-bom-notice.txt`、`gfm-spec.md`。

---

## 2. 八项硬指标实测结果总览

| # | 验证项 | 过关标准 | 实测数据 | 结论 |
|---|---|---|---|---|
| **1** | **候选依赖许可证全量审计** | 0 个 GPL/AGPL，包体增量 ≤ 20 MB | `npm run licenses` PASS（78 宽松 + 2 白名单 + 46 非本平台）；Tiptap/ProseMirror/docx 传递包 100% MIT/ISC；Tiptap 完整前端包仅 **674 KB raw / 209 KB gzip** | **PASS** |
| **2** | **Windows 中文输入与编辑器路线对比** | React 19 StrictMode 无报错、中文输入/表格/图片/撤销可用 | **路线 A（Tiptap 3.35.3）**：674 KB、React 19 StrictMode 通过、中文输入与撤销隔离通过、表格与 base64 内嵌图完整渲染（73 ms）；**路线 B（Univer Docs 1.6.3）**：9,417 KB（14× 体积）且 `createUniverDoc is not a function` → **淘汰路线 B，锁定路线 A** | **PASS** |
| **3** | **`.docx` 双向高保真往返** | `python-docx` + 真 WPS 文字打开 **0 修复弹窗** | 4 份核心样本（含 2 份真 WPS 文档 + 样式矩阵 + 100 页大文档）全部通过 `zipfile` CRC、全量 XML 解析与 `python-docx` 校验；`styles-matrix` / `wps-official-doc` / `wps-contract` 经本机真 **WPS 文字（`KWPS.Application`）** 实开 **3/3 通过，0 修复警告** | **PASS** |
| **4** | **100 页 / 5 万字大文档性能** | 解析 ≤ 2s、写出 ≤ 2s、渲染 ≤ 1.5s | 实测 `long-100p.docx`（64,605 汉字 + 20 张表）：解析 **37 ms**、写出 **120 ms**；Electron 同时渲染 **2 份长文档（129,210 汉字 + 40 张表）** 仅 **109 ms** | **PASS** |
| **5** | **未支持 OOXML 特性精准探测** | 加密/损坏/修订/批注/公式/SmartArt/文本框/宏 100% 检出，普通文档 0 误报 | `spike/w0/scan_docx.ts` 实测全部 13 份 `.docx`/`.docm`：**13/13 通过，0 漏报，0 误报**（含真 WPS 加密 `.docx`） | **PASS** |
| **6** | **中文字号与 TXT/MD 编码** | 中文字号表齐全，GB18030 生僻字与 GFM 无乱码 | 16 档中文字号（初号 42pt–八号 5pt）；GB18030 生僻字 `镕、喆、堃` 往返 0 乱码；UTF-8 BOM 与 GFM 表格 Markdown 识别 100% 准确 | **PASS** |
| **7** | **打印与导出矢量 PDF 还原度** | PDFium 提取汉字无乱码、标题/表格/页眉齐全 | `styles-matrix.docx` 经 `doc_print_html.ts` + Electron `printToPDF`：**173 ms** 生成 **110.7 KB** 矢量 PDF；`@embedpdf/engine`（PDFium wasm）提取 373 字符，`2026年度技术架构评审报告`、`128,500.00`、`基础平台研发部`、`阶段三技术验证页眉` 全部命中 | **PASS** |
| **8** | **多长文档内存压力** | 内存增量可控 | Electron 全进程工作集在同时加载 **129,210 汉字 + 40 张表**（相当于 2 份 100 页长文档）后仅增加 **+27 MB**（430 MB → 457 MB） | **PASS** |

---

## 3. W0 发现的关键工程要点（直接指导 W1–W4 实现）

1. **Tiptap 内嵌图片必须开启 `allowBase64: true`**：`@tiptap/extension-image` 默认拦截 `data:image/*` 协议；生产配置 `Image.configure({ allowBase64: true })` 后 `.docx` 内的 `word/media/*` 图片即可原生展示。
2. **文档载入与撤销历史隔离**：在 Tiptap 中通过 `setContent()` 载入文档后若 500 ms 内立即编辑并撤销，ProseMirror 默认历史分组可能把载入动作一起撤销；W1 实现时应在编辑器创建时直接传入初始内容或用独立 `key={tab.id}` / 隔离事务载入，确保 `Ctrl+Z` 绝不会把刚打开的文档撤销为空白。
3. **WPS 文字 COM 加密要点**：WPS 文字 COM 加密需先设 `doc.Password = "..."` 再 `SaveAs2(..., FileFormat=12)`，已固化进 `tools/samples/word/build_word_samples.py`。
4. **锁定精确依赖清单**：
   - `dependencies`：`docx@9.18.0`（MIT）、`saxes@6.0.0`（ISC，已复用）
   - `devDependencies`（由 Vite 懒打包进 `WordHost` chunk，不重复打入 `app.asar`）：`@tiptap/core@3.35.3`、`@tiptap/pm@3.35.3`、`@tiptap/react@3.35.3`、`@tiptap/starter-kit@3.35.3`、`@tiptap/extension-text-align@3.35.3`、`@tiptap/extension-text-style@3.35.3`、`@tiptap/extension-highlight@3.35.3`、`@tiptap/extension-table@3.35.3`、`@tiptap/extension-image@3.35.3`、`@tiptap/extensions@3.35.3`。
