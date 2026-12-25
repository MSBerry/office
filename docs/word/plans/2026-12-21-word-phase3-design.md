# 开卷办公 第三期：文字文档模块（Word / `.docx`）设计

> 2026-12-21 定稿（W0 技术验证 8/8 全部通过，锁定 Tiptap/ProseMirror 3.35.3 + `docx@9.18.0` + `fflate/saxes`，详见 `docs/word/W0_SPIKE_REPORT.md`）。承接第一期 PDF 工具（`v0.6.0-alpha.1`）与第二期电子表格模块（`v1.0.0-rc.1` 已完成 S0–S5），在现有 Electron 三进程桌面外壳上补齐办公套件第三块核心拼图——文字文档（`.docx` / `.md` / `.txt`）。

---

## 1. 目标与范围

在复用现有无边框多标签桌面外壳（红标 PDF · 绿标表格 · **新增蓝标文字**）、原子保存、外部冲突检测、3 分钟崩溃恢复、独立任务进程（`utilityProcess`）、许可证闸门与自动更新的前提下，交付一款**纯离线、宽松开源、中文排版可靠、不静默破坏原 `.docx` 复杂对象**的 Windows 桌面文字处理器。

### 第三期做

- **三模块统一外壳演进**：
  - 同窗口混开 **PDF（红） / 表格（绿） / 文字（蓝）** 标签页，统一未保存 `•` 提示、关闭/退出多文档保存清单与 3 分钟崩溃恢复。
  - 首页新增「新建空白文档」入口、标签栏 `+` 快捷新建菜单（新建文字 / 新建表格）、最近文件筛选扩展为 **`全部 / PDF / 表格 / 文字`**。
  - 扩展 Windows 文件关联与拖拽/多选启动：新增 `.docx`、`.md`、`.txt`。
- **高频文字编辑与排版**：
  - 富文本段落编辑：标题大纲（H1–H6 + 左侧目录大纲导航）、字体（中文字体优先：微软雅黑/宋体/黑体/楷体/仿宋）、字号（支持中文号字如小四/五号与 pt 双向对应）、加粗/斜体/下划线/删除线、上下标、文字色/高亮底色、对齐（左/中/右/两端对齐）、首行缩进、行距与段前段后间距。
  - 列表与结构：无序/有序多级列表、引用块、分割线、代码块（对 `.md` 友好）。
  - 表格与媒体：文档内嵌表格（增删行列、合并/拆分单元格、底纹与边框、表头跨页重复）、插入本地图片（PNG/JPG/WebP，调整宽高等比缩放与对齐）、超链接、分页符。
  - 查找与替换（`Ctrl+F` / `Ctrl+H`，支持区分大小写与全部替换）、实时字数统计（中文字符 / 英文单词 / 段落数，显示于底部状态栏）、独立撤销/重做。
- **`.docx` / `.md` / `.txt` 双向文件读写（运行于任务进程 `utilityProcess`）**：
  - `.docx` 高保真双向转换：支持段落样式、字符格式、标题层级、列表、内嵌表格、内嵌图片（`word/media/*`）、超链接、页面纸张与页边距、页眉/页脚基础文本。
  - **未支持 OOXML 对象防误删保护**：沿用第二期表格的 `fflate` ZIP 扫描策略，打开含**审阅修订（Track Changes）、批注线程、SmartArt、OMML 数学公式、文本框/浮动形状、艺术字、内容控件、VBA 宏（`.docm`）、加密 `.docx`** 的文档时，顶部温和提示检出特性，覆盖保存前强制弹窗提醒并引导「另存为副本」，**绝不静默丢弃原文件复杂对象**。
  - `.md`（CommonMark / GFM 表格）与 `.txt`（自动探测 UTF-8 / UTF-8 BOM / GB18030）导入与导出。
- **页面设置、真机打印与导出矢量 PDF 套件联动**：
  - 页面设置（A4 / A3 / Letter、纵横向、页边距、可选页眉/页脚与页码）。
  - `Ctrl+P` 真机打印与一键「**导出为矢量 PDF**」（通过 Chromium `printToPDF` 生成矢量汉字可选中可检索的 PDF），导出后支持「**在开卷办公中打开**」直接进入 PDF 标签继续批注、加水印、签章或加密。
  - 首页快捷工具新增「**文字转 PDF**」一键入口。

### 第三期不做（及原因）

| 不做 | 原因 |
|---|---|
| 复杂杂志级多栏浮图文混排 / 文本框自由拖拽 / SmartArt 编辑 | Word 原生 VML/DrawingML 浮动锚点与图文环绕算法复杂度极高，开源生态无等价实现；第三期做内嵌图片与标准单栏文档，遇到复杂文本框/SmartArt 触发防误删保护 |
| 审阅修订（Track Changes）完整编辑态与多人批注合并 | 修订标记需侵入整个文档模型与撤销栈；第三期仅探测保护，不静默清除原修订 |
| 二进制 `.doc`（Word 97-2003）编辑写回 | 封闭二进制格式（CFB/FIB），风险高；打开时明确引导先在原软件另存为 `.docx` |
| 加密 `.docx`（密码保护文档） | 同表格模块，识别 OLE2 加密魔数后明确提示原因，不误报“文件损坏” |
| 高保真 PDF 转可编辑 `.docx`（版面还原引擎） | 属于重型版面分析/重构算法，独立成专项；第三期先交付「文字 → 矢量 PDF」单向高保真闭环，PDF → Word 后续单独立项评估 |
| 实时多人协同、云端同步、AI 联网改写 | 坚守开卷办公纯离线、零遥测、文档不离本机底线 |

---

## 2. 硬约束（延续第一、二期铁律）

- **宽松许可证铁律**：生产依赖仅允许 MIT / Apache-2.0 / BSD / ISC / OFL，每次合并与打包必过 `npm run licenses` 闸门；**GPL / AGPL / 商业专有依赖一律禁止**（如 CKEditor GPL、TinyMCE GPL、Syncfusion/Apryse/Univer Pro 商业包全部排除）。
- **零遥测与纯离线**：编辑、`.docx` 读写、字数统计、打印与导出 PDF 100% 本地离线；日志绝不记录正文内容、标题或密码。
- **数据安全底线**：原子写盘（`atomicWriteFile`）、外部修改冲突检测、文件占用引导另存为、未支持 OOXML 对象防误覆盖保护、3 分钟 gzip 崩溃恢复（`userData/recovery/<id>.doc.gz`）。
- **精确版本锁定**：`package.json` 全部新增依赖不带 `^`。
- **安装包增量预算**：当前 `1.0.0-rc.1`（PDF + 表格）总安装包为 **268.04 MB**；第三期文字模块目标安装包增量 **≤ 20 MB**（优先争取 ≤ 5 MB）。

---

## 3. 核心技术路线对比（W0 实测拍板）

### 3.1 富文本编辑器引擎：路线 A（ProseMirror / Tiptap）vs 路线 B（Univer Docs 1.6.3）

与表格模块（Canvas 网格天然胜出）不同，文字文档对 **Windows 中文输入法（微软拼音 / 搜狗 / 微信输入法组合态 IME）、系统剪贴板富文本互拷、屏幕阅读器与高分屏亚像素清晰度** 极度敏感，因此第三期不预设结论，而在 **W0** 用真实中文公文与合同样本对两条宽松开源路线做硬指标实测：

| 维度 | 路线 A：**ProseMirror + Tiptap（MIT）** | 路线 B：**Univer Docs 开源版（`@univerjs/preset-docs-core@1.6.3`，Apache-2.0）** | 备选观察：**Canvas-Editor（MIT）** |
|---|---|---|---|
| **许可证** | **MIT**（核心与全部开源扩展） | **Apache-2.0**（与现有 Sheets 1.6.3 底座共享） | MIT |
| **Windows 中文 IME 输入法体验** | **极佳**（原生 DOM `contenteditable` + ProseMirror 十年级 IME 适配，微软拼音/搜狗零吞字、候选框定位精准） | 需 W0 实测 Canvas 自绘光标 + 隐藏 textarea 对中文输入法、选词回删、全角标点的稳定性 | 需实测 Canvas IME 兼容性 |
| **A4 纸张分页视图** | 默认为连续纸张流式视图（可配 A4 纸张卡片宽度 + 显式分页符 + 打印预览精确分页；社区分页插件在 W0 评估） | **原生 Canvas 纸张分页视图**（支持页眉/页脚所见即所得分页） | 原生 Canvas 分页视图 |
| **文档内表格 / 列表 / Markdown / 样式扩展** | **极其成熟**（合并单元格、表头行、多级列表、标题大纲、查找替换、粘贴 Word HTML 清洗） | 开源版 Docs 表格/列表/工具栏完整度弱于 Sheets，需 W0 实测边界 | 偏向电子病历场景，社区生态较小 |
| **安装包体积增量** | 极小（~0.8–1.5 MB gzip 前 JS/CSS，且按需懒加载） | 极小（复用已有 `@univerjs/core@1.6.3`） | 较小 |
| **打印与导出 PDF** | **天然高保真**（语义化 HTML/CSS 经 `print-html` 排版直接交给 Chromium `printToPDF`，矢量汉字、表格跨页重复表头、中文字号与行距精准） | 同样走自定义 `doc-print-html.ts` + `printToPDF` | 可导出或转 HTML |

**W0 决策规则**：
- 若 **ProseMirror + Tiptap（MIT）** 在 W0 验证中展现出明显更稳的 Windows 中文 IME、表格编辑、Word/WPS 剪贴板互拷与 Markdown 支持，且 A4 纸张模拟视图 + 打印预览分页满足日常办公预期，则定案 **路线 A（Tiptap/ProseMirror）**；
- 若 **Univer Docs 1.6.3** 在 W0 的中文 IME、表格编辑、复杂 `.docx` 映射与内存占用全部达标，则可选 **路线 B** 实现与表格模块统一引擎底座。

### 3.2 `.docx` 双向读写层设计（独立任务进程 `src/word-io/`）

同第二期一样，绝不把核心数据安全交给单向或黑盒库，而是自建清晰的内部文档中间表示 **`KaijuanDocAst`**（纯 JSON，可序列化、可 gzip 崩溃恢复、与编辑器引擎解耦）：

```
.docx (ZIP/OOXML) ──► [src/word-io/scan.ts (fflate)] ──► 加密/损坏/未支持特性清单
                   ──► [src/word-io/docx-read.ts]     ──► KaijuanDocAst (JSON)
                                                               │
                                         ┌─────────────────────┴─────────────────────┐
                                         ▼                                           ▼
                         [渲染进程 WordHost 编辑器]                  [src/word-io/print-html.ts]
                                         │                                           │
                                         ▼                                           ▼
                   ◄── [src/word-io/docx-write.ts (docx MIT)]       [主进程 print / printToPDF]
```

| 层级 | 候选库（W0 实测锁定精确版本） | 许可证 | 职责 |
|---|---|---|---|
| `.docx` 特性扫描 | 复用已有 `fflate@0.8.3` | MIT | 精准识别加密 OLE2、损坏 ZIP、修订（`w:ins`/`w:del`）、批注（`word/comments.xml`）、SmartArt（`word/diagrams/`）、OMML 公式（`m:oMath`）、文本框（`w:txbxContent`）、VBA 宏（`vbaProject.bin`） |
| `.docx` 读取解析 | `fflate@0.8.3` + `saxes`（或 `fast-xml-parser`）自研 OOXML 解析器 | MIT | 解析 `word/document.xml`、`styles.xml`、`numbering.xml`、`header/footer*.xml`、`_rels/document.xml.rels`、`word/media/*`，完整保留段落样式、字号、颜色、对齐、缩进、行距、列表、表格（含 `gridSpan`/`vMerge` 合并）、图片与超链接 |
| `.docx` 写出打包 | `docx`（npm，MIT，W0 实测体积与 `python-docx` / WPS 兼容性） | MIT | 生成标准合法 OOXML `.docx`，支持纸张边距、页眉页脚、段落/字符样式、多级列表、合并表格、内嵌图片与超链接 |
| 独立交叉校验（仅测试） | Python `python-docx` + 本机真 **WPS 文字（`KWPS.Application` COM）** | MIT（测试用） | 延续铁律：**不用自己写的读写库验自己**，所有写出 `.docx` 必经 `zipfile` + XML 语法 + `python-docx` + WPS 文字实开零修复警告验收 |

---

## 4. 外壳与模块集成架构

1. **标签类型扩展**：`TabKind = 'pdf' | 'sheets' | 'word'`（红 `PDF` / 绿 `表格` / 蓝 `文字`）。
2. **按需懒加载**：`LazyWordHost` 仅在首次打开/新建文字文档时动态加载，纯 PDF 或纯表格会话零内存与启动耗时开销。
3. **任务进程扩展**：在 `src/main/jobs-worker.ts` 新增 `word-open` 与 `word-serialize` 两类任务，保持主进程与渲染进程始终流畅。
4. **崩溃恢复扩展**：在 `src/main/recovery.ts` 新增 `recovery:saveDoc` / `recovery:restoreDoc`，以 gzip 压缩的 `KaijuanDocAst`（含内嵌图片引用）每 3 分钟自动写入 `userData/recovery/<id>.doc.gz`。
5. **打印与导出 PDF 复用**：沿用 S4 跑通的 `withHiddenPrintWindow` + `webContents.print()` / `webContents.printToPDF()` 管道，在 `src/word-io/print-html.ts` 输出支持 `@page` 纸张边距、页眉页脚、中文行距与表格跨页重复表头的打印 HTML，导出后直接「在开卷办公中打开」进入红色 PDF 标签。

---

## 5. W0 技术验证清单（开写业务代码前必须 8/8 全过）

建立独立文字样本语料（`F:\tmp\kaijuan-samples\word\`，脚本入库 `tools/samples/word/build_word_samples.py`，含本机真 **WPS 文字 `KWPS.Application`** 导出的中文红头公文/合同/带表格与图片报表 + `python-docx` 生成的样式矩阵/长文档 100 页/边界加密与修订样本）：

| # | 验证项 | 过关标准 | 不过关预案 |
|---|---|---|---|
| **1** | **候选依赖全量许可证审计** | Tiptap/ProseMirror、`docx`（及 Univer Docs 如参评）全部生产传递依赖跑 `npm run licenses`，**0 个 GPL/AGPL**，安装包增量 ≤ 20 MB | 剔除问题包或切换至另一条宽松路线 |
| **2** | **Windows 中文 IME 与高分屏编辑器实测** | 在 Electron 45 + React 19 + Tailwind CSS 4 下对比路线 A（Tiptap/ProseMirror）与路线 B（Univer Docs 1.6.3）：中文输入、粘贴 Word/WPS 富文本、表格编辑、撤销重做均无样式塌陷与 StrictMode 报错，给出选型定案 | 按实测结果锁定优胜引擎 |
| **3** | **`.docx` 双向高保真往返** | 中文合同/公文/简历/表格+图片 4 份真实样本经 `docx-read → KaijuanDocAst → docx-write` 往返，由 **`python-docx` + 本机真 WPS 文字（`KWPS.Application`）** 打开确认 **0 修复弹窗**、段落/样式/合并表格/图片/超链接完整保留 | 补齐 OOXML 解析与写出映射缺口 |
| **4** | **大文档性能基准（100 页 / 5 万汉字 + 20 张表）** | 任务进程解析 ≤ 2 秒、写出 ≤ 2 秒、编辑器首屏渲染 ≤ 1.5 秒、连续打字无明显掉帧 | 优化 AST 结构或启用虚拟化渲染 |
| **5** | **未支持 OOXML 对象精准探测** | 加密 `.docx`、损坏文件、含修订（Track Changes）、批注、SmartArt、OMML 公式、文本框、VBA 宏（`.docm`）全部 **100% 精准识别**，普通 `.docx` **0 误报** | 补齐 XML 特征探测规则 |
| **6** | **中文字号/字体/行距与中文 TXT/MD 编码** | 中文字号（初号–八号 ↔ pt）精准换算；GB18030 / UTF-8 BOM 中文 `.txt` 与 GFM `.md`（含表格与代码块）双向无乱码 | 校准字号表与编码检测优先级 |
| **7** | **打印与导出矢量 PDF 还原度** | 含标题、首行缩进、中文宋体/微软雅黑、合并单元格表格与内嵌图片的文档经 `word-io/print-html.ts` + `printToPDF` 输出 PDF，用 PDFium 验证文字可选中可搜、图片清晰、表格不乱行 | 调优打印 CSS 与分页规则 |
| **8** | **三模块同开内存压力测试** | 同窗口同时打开 1 份 PDF + 1 份表格 + 2 份长文字文档，来回切换流畅、总内存峰值可控、关闭标签正确释放内存 | 调整懒加载与实例释放策略 |

---

## 6. 里程碑规划（W0 → W5）

| 里程碑 | 内容 | 目标版本 |
|---|---|---|
| **W0 技术验证** | 建文字样本语料（含真 WPS 文字导出），实测上表 8 项硬指标；输出带实测数据的 `docs/word/W0_SPIKE_REPORT.md`，锁定文字引擎（Tiptap/ProseMirror 3.35.3）与 `.docx` 读写依赖精确版本（`docx@9.18.0` + `saxes@6.0.0`）。**2026-12-21 完成（8/8 通过）** | — |
| **W1 三模块外壳演进 + 文字编辑骨架** | 外壳支持 `pdf / sheets / word` 蓝标文字标签与新建空白文档、接入定案文字编辑器（中文界面 + 基础富文本/标题/列表/撤销）、任务进程基础 `.docx/.txt/.md` 读写、原子保存与 `.docx/.md/.txt` 文件关联。**2026-12-21 完成**，见 `docs/word/W1_REPORT.md` | `1.1.0-alpha.1` |
| **W2 高保真 `.docx` 双向转换 + 数据安全** | 补全段落/字符样式、中文字号与行距缩进、多级列表、合并表格、内嵌图片、超链接、页眉页脚读写；未支持对象防误覆盖弹窗；文字 3 分钟 gzip 崩溃恢复。**2026-12-22 完成**，见 `docs/word/W2_REPORT.md` | `1.2.0-alpha.1` |
| **W3 长文档效率与高阶编辑** | 左侧标题大纲目录跳转、查找与替换（`Ctrl+F`/`Ctrl+H`）、状态栏实时字数统计、表格行列/合并/边框工具、格式刷、与 WPS/Word 剪贴板富文本互拷优化、Markdown 导入导出。**2026-12-22 完成**，见 `docs/word/W3_REPORT.md` | `1.3.0-alpha.1` |
| **W4 页面设置 + 打印 + 导出矢量 PDF 与套件联动** | `word-io/print-html.ts` 排版引擎、页面设置弹窗（纸张/边距/页眉页脚/页码）、`Ctrl+P` 真机打印、一键导出矢量 PDF 并直接在开卷办公 PDF 标签打开、首页 `全部/PDF/表格/文字` 筛选与「文字转 PDF」入口。**2026-12-23 完成**，见 `docs/word/W4_REPORT.md` | `1.4.0-alpha.1` |
| **W5 性能打磨 + 互操作回归 + 阶段三收官** | 100 页长文档性能调优、真实 WPS 文字（`KWPS.Application`）+ `python-docx` 全量互操作回归、三模块全量 Playwright E2E、许可声明与安装包体积复核、正式版发版。**2026-12-25 完成**，见 `docs/word/W5_REPORT.md` 与 `docs/releases/v2.0.0-rc.1.md` | `2.0.0-rc.1` |
