# 开卷办公 · 阶段三（文字文档）W5 里程碑收官报告

- **目标版本**：`2.0.0-rc.1`（标签 `v2.0.0-rc.1`）
- **分支**：`w5-word-polish`（合并至 `main`）
- **日期**：2026-12-25
- **新增外部依赖**：0 个（80 个宽松/白名单生产包，0 个 GPL/AGPL）

---

## 1. 本期核心交付

1. **100 页长文档性能基准与输入防抖调优（`WordHost.tsx` + `tests/integration/w5-word-interop-perf.test.ts`）**
   - 实测 100 页 / 6.4 万汉字 + 20 张表格真实长文档（`long-100p.docx`，521 块）全管道耗时：
     - `.docx` 解析（`docxBytesToAst`）：**19.0 ms**（预算 ≤ 2,000 ms，快 105×）
     - 转编辑器 HTML（`astToEditorHtml`）：**2.7 ms**
     - HTML 回转 AST（`editorHtmlToAst`）：**4.0 ms**
     - 写出 `.docx`（`astToDocxBytes`）：**57.5 ms**（预算 ≤ 2,000 ms，快 35×）
     - 打印排版 HTML（`buildWordPrintHtml`）：**2.7 ms**
   - 为 `SingleWordEditor` 实时字数/中文字/段落统计与大纲重建增加 **120 ms 防抖**（首屏 `onCreate` 仍即时上报，卸载自动清理），保证 100 页长文档连续中文 IME 敲击零卡顿。
2. **独立 `zipfile` + XML + `python-docx` + 本机真实 WPS 文字（`KWPS.Application`）互操作回归（`tools/samples/word/verify_interop.py`）**
   - 对 4 份核心真实样本（全样式矩阵、100 页长文档、真 WPS 公文、真 WPS 合同）走完整生产管道（`docxBytesToAst → astToEditorHtml → editorHtmlToAst → astToDocxBytes`）往返写出；
   - 独立校验结果（`all_ok: true`）：

| 样本 | `zipfile` + XML 校验 | `python-docx` 读回 | 真 WPS 文字（`KWPS.Application` COM）实开 |
|---|---|---|---|
| `styles-matrix.docx` | 0 错 | 13 段 · 1 表 · 1 图 · 页眉/金额完整 | **0 修复警告**（30 段 · 1 表 · 356 字） |
| `long-100p.docx` | 0 错 | 501 段 · 20 表 · 65,507 字 | **0 修复警告**（1,002 段 · 20 表 · 66,107 字） |
| `wps-official-doc.docx` | 0 错 | 7 段 · 95 字 | **0 修复警告**（7 段 · 94 字） |
| `wps-contract.docx` | 0 错 | 5 段 · 1 表 · 含「甲方（盖章）」 | **0 修复警告**（14 段 · 1 表 · 105 字） |

3. **阶段三收官三模块端到端验收（`tests/e2e/smoke.spec.ts` 第 17 项）**
   - 同一窗口同时打开 PDF（`contract.pdf`）+ 表格（`styles-matrix.xlsx`）+ 100 页长文字文档（`long-100p.docx`），验证 100 页长文档渲染、字数/段落统计、大纲列表展开、红/绿/蓝三模块无缝切换无崩溃，并核对关于弹窗第三方许可声明完整收录 `@tiptap/core`、`docx`、`Univer`、`@office-kit/xlsx`。

---

## 2. 全量质量与发版验收

| 验证项目 | 结果 | 详情 |
|---|---|---|
| 许可证闸门（`npm run licenses`） | **通过** | 宽松 78 个 + 白名单确认 2 个 = **80 个生产包，0 个 GPL/AGPL** |
| 第三方许可声明（`npm run notices`） | **通过** | `THIRD_PARTY_NOTICES.md` 已同步收录 80 个包 |
| Vitest 单元与集成测试（`npm test`） | **40 / 40 文件通过** | **160 / 160 用例全绿**（含新增 `w5-word-interop-perf.test.ts`） |
| Python 测试（`npm run test:py`） | **44 / 44 通过** | 7.29s |
| Playwright Electron E2E（`npx playwright test`） | **17 / 17 通过** | 2.1m 全绿，覆盖一期 PDF（M0–M5）、二期表格（S1–S5）、三期文字（W1–W5）全链路 |
| Windows x64 安装包（`npm run build`） | **通过** | `release/kaijuan-office-2.0.0-rc.1-setup.exe`：**268.03 MB**（较二期 `1.0.0-rc.1` 268.04 MB 增量 **-0.01 MB**，远低于 20 MB 预算） |

---

## 3. 阶段三里程碑总览（W0–W5 全部达成）

- **W0**：技术验证 8/8 通过，锁定 Tiptap/ProseMirror `3.35.3`（MIT）+ `docx@9.18.0`（MIT）+ `saxes@6.0.0`（ISC）
- **W1（`1.1.0-alpha.1`）**：三模块外壳（PDF / 表格 / 文字蓝标标签）+ 文字编辑器骨架 + 文件关联
- **W2（`1.2.0-alpha.1`）**：高保真 `.docx` 双向转换（中文字号/行距/首行缩进/上下标/合并单元格/底纹/超链接/页眉页脚）+ 未支持对象防误覆盖 + 3 分钟 `.doc.gz` 崩溃恢复
- **W3（`1.3.0-alpha.1`）**：左侧标题大纲侧栏、全文查找替换（单次事务可撤销全部替换）、格式刷、详细中英文字数统计、导出 MD/TXT（UTF-8 / BOM / GB18030）
- **W4（`1.4.0-alpha.1`）**：页面设置、`Ctrl+P` 真机打印、一键导出矢量 PDF 直入同窗 PDF 标签检索、首页「文字转 PDF」入口
- **W5（`2.0.0-rc.1`）**：100 页长文档性能打磨、真 WPS 文字 + `python-docx` 全量互操作回归、三模块收官 E2E 与 RC 发版
