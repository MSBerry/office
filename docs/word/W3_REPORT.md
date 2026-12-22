# 开卷办公 · 阶段三（文字文档）W3 里程碑报告

- **目标版本**：`1.3.0-alpha.1`
- **分支**：`w3-word-advanced`（合并至 `main`）
- **日期**：2026-12-22
- **新增外部依赖**：0 个（继续复用 Tiptap/ProseMirror `3.35.3`、`docx@9.18.0`、`saxes@6.0.0`、`iconv-lite`）

---

## 1. 本期核心交付

1. **文档统计、标题大纲与精确检索纯逻辑（`src/renderer/src/modules/word/doc-tools.ts` + `doc-tools.test.ts`）**
   - `computeWordStats` / `countDocParagraphs`：实时统计总字符数、非空字符数、中文字数、英文词数与非空段落数。
   - `extractOutlineFromDoc`：按文档顺序提取全部 H1–H6 标题及其 ProseMirror 位置。
   - `findMatchesInDoc`：支持跨段落与表格单元格的全文精确匹配（区分/不区分大小写）。
2. **ProseMirror 原生高亮查找与单事务可撤销替换（`src/renderer/src/modules/word/extensions.ts` + `word.css` + `WordHost.tsx`）**
   - 新增 `WordSearchHighlight` 扩展与 `SEARCH_PLUGIN_KEY`，通过 `Decoration.inline` 渲染全部命中高亮（`.kaijuan-find-match`）与当前命中项（`.kaijuan-find-active`）。
   - 接入全局快捷键 `Ctrl+F`（查找）与 `Ctrl+H`（查找并展开替换），支持 `Enter` / `Shift+Enter` 前后跳转、区分大小写、单个替换与**单次 ProseMirror 事务全部替换**（按一次 `Ctrl+Z` 完整撤销全部替换）。
3. **可折叠左侧标题大纲侧栏与格式刷（`WordHost.tsx`）**
   - 顶部操作栏新增「大纲 (N)」开关，展开左侧大纲侧栏，按 H1–H6 层级缩进展示标题，点击平滑滚动并定位光标。
   - 排版工具栏新增「格式刷」：捕获当前选区字符格式（粗/斜/下划线/删除线/上下标/字体/字号/字色/高亮），拖选目标文字后一键应用并自动复位，按 `Esc` 可取消。
4. **导出 Markdown / 纯文本弹窗（`src/renderer/src/modules/word/ExportTextDialog.tsx`）**
   - 支持导出为 `.md`（保留标题、列表、表格、链接）或 `.txt`，支持 `UTF-8`、`UTF-8 BOM`、`GB18030 / GBK` 三种字符编码。
   - 自动派生同目录副本路径（`<文件名>_导出.md/.txt`），支持自定义路径或另存为窗口，绝不覆盖源 `.docx`。
5. **ProseMirror 脏标精确同步修复（`WordHost.tsx` + `src/renderer/src/shell/store.ts`）**
   - 发现并修复 `@tiptap/extensions@3.35.3` 默认 `TrailingNode` 插件在文档以表格/图片结尾时未设置 `addToHistory: false` 导致点击大纲即误标脏的问题（配置 `StarterKit.configure({ trailingNode: false })`）。
   - 采用 ProseMirror 文档树等价比对（`ed.state.doc.eq(cleanBaseline)`）结合 `undoDepth === 0` 与页眉页脚比对，撤销回到初始/已保存状态后标签脏点自动消除。

---

## 2. 自动化验证结果

| 验证项目 | 结果 | 详情 |
|---|---|---|
| 许可证闸门（`npm run licenses`） | **通过** | 宽松 78 个 + 白名单确认 2 个 = 80 个生产包，0 个 GPL/AGPL |
| 第三方许可声明（`npm run notices`） | **通过** | `THIRD_PARTY_NOTICES.md` 已同步收录 80 个包 |
| TypeScript 类型检查 + 编译（`npm run build:app`） | **通过** | `WordHost` 懒加载 chunk `1,092.65 kB` |
| Vitest 单元与集成测试（`npm test`） | **38 / 38 文件通过** | **154 / 154 用例全绿**（含新增 `doc-tools.test.ts`） |
| Python 测试（`npm run test:py`） | **44 / 44 通过** | 5.50s |
| Playwright 端到端测试（`npx playwright test`） | **15 / 15 通过** | 含新增 W3 用例（7.2s）：大纲导航、`Ctrl+H` 全部替换 + 单次 `Ctrl+Z` 撤销并消脏点、字数/中文/段落状态栏、导出 `.md` 与 `GB18030` `.txt` |
| Windows x64 安装包（`npm run build`） | **通过** | `release/kaijuan-office-1.3.0-alpha.1-setup.exe`：**268.03 MB**（较 `1.0.0-rc.1` 增量 **-0.01 MB**，远低于 20 MB 预算） |

---

## 3. 下一步计划（W4 · `1.4.0-alpha.1`）

- 实现生产级 `src/word-io/print-html.ts`（纸张 A4/A3/Letter、横纵向、页边距、页眉页脚与页码、完整字体/字号/行距/表格/图片排版）及单元测试；
- 扩展主进程 `print:word`、`word:exportPdf`、`dialog:openWord` 管道，复用隐藏安全渲染窗口；
- 在文字模块工具栏新增「页面设置与打印」（`Ctrl+P`）及「导出 PDF」，导出矢量 PDF 后支持一键「在开卷办公中打开」直入红标 PDF 标签；
- 首页右侧快捷工具补全「文字转 PDF」入口，并新增 W4 Playwright E2E（第 16 项）验证 `.docx` → 矢量 PDF → 本应用 PDFium 检索中文全链路。
