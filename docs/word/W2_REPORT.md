# W2 里程碑交付报告：高保真 `.docx` 排版 + 表格合并/底纹 + 文字 3 分钟崩溃恢复

- **版本**：`1.2.0-alpha.1`
- **完成日期**：2026-12-22
- **分支**：`w2-word-fidelity-recovery` → 合并至 `main`
- **新增外部依赖**：0 个

---

## 1. 核心交付内容

### 1.1 高保真 `.docx` 双向排版增强（`src/word-io/docx-io.ts` & `src/word-io/html-codec.ts`）
- **纵向跨行合并双向保真（`w:vMerge` ↔ HTML `rowspan`）**：
  - 读取 `.docx` 时按逻辑列槽追踪 `w:vMerge restart/continue`，精确合并跨行单元格 `rowspan` 并剔除续接占位单元，确保 Tiptap 表格结构不错位。
  - 写出 `.docx` 时按逻辑列槽自动为 `rowspan > 1` 的单元格在后续行补齐 `VerticalMergeType.CONTINUE` 续接单元格与对应 `columnSpan`，保证 Word / WPS 实开零错位。
- **上下标双向映射**：打通 OOXML `w:vertAlign`（`subscript` / `superscript`）↔ `<sub>` / `<sup>` ↔ `docx` `subScript` / `superScript`。
- **完整保留段落与字符细节**：中文字号 `pt`、行距（`line-height` ↔ `w:spacing w:line`）、首行缩进（`text-indent` ↔ `w:ind w:firstLine`）、单元格底纹（`background-color` ↔ `w:shd w:fill`）及页眉/页脚。

### 1.2 Tiptap 自定义中文排版扩展与表格上下文工具条
- **`src/renderer/src/modules/word/extensions.ts`**：零新增外部依赖实现 `FontSize`、`ParagraphLayout`（行距/首行缩进）、`SubscriptMark` / `SuperscriptMark` 与 `ShadedTableCell` / `ShadedTableHeader`。
- **`src/renderer/src/modules/word/WordHost.tsx`**：
  - 工具栏新增 **16 档中文字号（初号 42pt – 八号 5pt）**、**行距（1.0 / 1.15 / 1.5 / 2.0）**、**首行缩进 2 字符（24pt）**、**上标 `X²` / 下标 `X₂`**、以及 React 弹窗式 **超链接设置/移除**。
  - A4 纸张顶部与底部升级为可实时编辑的 **页眉/页脚输入框**，改动即时标脏并写回 `.docx`。
  - 光标落入表格时自动展示 **表格上下文工具条**（上方/下方插行、删行、左侧/右侧插列、删列、合并/拆分单元格、5 色单元格底纹、删除表格）。

### 1.3 文字文档 3 分钟 gzip 崩溃恢复（`userData/recovery/<id>.doc.gz`）
- **`src/main/recovery.ts` / `src/main/ipc.ts` / `src/preload/index.ts` / `App.tsx`**：
  - 新增 `recovery:saveWord` 与 `recovery:restoreWord` 通道，将未保存文字文档的 `{ html, ast }` gzip 压缩写入 `.doc.gz`（与 PDF `.pdf`、表格 `.sheet.gz` 共存统一恢复体系）。
  - 启动时在顶部恢复横幅列出遗留文字文档副本，点击「恢复」载入脏标蓝标标签；保存、关闭或退出放弃时成对清理 `.doc.gz` 与 `.json`。

---

## 2. 自动化测试与合规验收

| 验收项 | 命令 | 结果 |
|---|---|---|
| 许可证闸门 | `npm run licenses` | **PASS**（78 宽松 + 2 白名单 + 46 本平台未安装，0 新增依赖） |
| 第三方许可声明 | `npm run notices` | **PASS**（80 个包 + Tiptap/ProseMirror 补充声明） |
| TypeScript 类型检查 | `npm run typecheck` | **PASS**（node + web 均 0 错误） |
| Vitest 单元 + 集成测试 | `npm test` | **PASS**（**37 文件 / 152 用例全绿**，含新增 `vMerge`/上下标与 `.doc.gz` 恢复单测） |
| Python 校验测试 | `npm run test:py` | **PASS**（44/44 全绿） |
| Playwright Electron E2E | `npx playwright test` | **PASS**（**14/14 全绿**，含 W2 `.doc.gz` 崩溃恢复 + 页眉/页脚/首行缩进/中文字号编辑保存清理链路） |

---

## 3. 安装包体积复核

- 产物：`release/kaijuan-office-1.2.0-alpha.1-setup.exe`
- 体积：**281,048,367 字节（268.03 MB）**（较 W1 仅 +5 KB，仍低于阶段二 `1.0.0-rc.1` 的 268.04 MB）。
