# W1 里程碑交付报告：三模块外壳演进 + 蓝标文字编辑器骨架 + 任务进程读写

- **版本**：`1.1.0-alpha.1`
- **完成日期**：2026-12-21
- **分支**：`w1-word-skeleton` → 合并至 `main`

---

## 1. 核心交付内容

### 1.1 生产级文字文档 I/O 层（`src/shared/word.ts` & `src/word-io/`）
- **`src/word-io/scan.ts`**：`.docx` / `.docm` 精准探测器，识别加密 OLE2、损坏 ZIP，以及审阅修订（`w:ins`/`w:del`）、批注（`word/comments.xml`）、数学公式（`m:oMath`）、SmartArt（`word/diagrams/`）、文本框（`w:txbxContent`）与 VBA 宏（`vbaProject.bin`）。
- **`src/word-io/docx-io.ts`**：`fflate@0.8.3` + `saxes@6.0.0` 流式 SAX 读取 `.docx` 为透明中间层 `KaijuanDocAst`，并通过 `docx@9.18.0`（MIT）双向写出标准 OOXML（保留标题、中文字体 `eastAsia`、字号、加粗/斜体/下划线/删除线、颜色、高亮、对齐、首行缩进、行距、列表、合并表格与底纹、内嵌 PNG/JPEG 图片、外部超链接、页眉页脚与页面边距）。
- **`src/word-io/text-io.ts`**：`.txt` 与 `.md`（含标题、加粗/斜体/删除线/链接、列表、GFM 表格、代码块）双向转换，自动识别 UTF-8 / UTF-8 BOM / GB18030（中文生僻字零乱码）。
- **`src/word-io/html-codec.ts`**：零 DOM 依赖的 `KaijuanDocAst <-> Tiptap HTML` 双向编解码器，全部运行于独立任务进程 `utilityProcess`。

### 1.2 任务进程、命令行与打包瘦身
- **`src/jobs/index.ts` & `src/main/ipc.ts`**：接入 `word-open` / `word-serialize` 任务，日志绝不记录正文内容；文件选择器扩展支持 `.docx / .md / .txt`。
- **`src/main/argv.ts` & `electron-builder.yml`**：扩展命令行多文件打开与 Windows 文件关联至 `.pdf / .xlsx / .csv / .docx / .md / .txt`。
- **打包优化（`electron.vite.config.ts` & `electron-builder.yml`）**：将 `docx` 与 `@office-kit/xlsx` 由 `electron-vite` 按需 tree-shake 打入 `out/main/jobs.cjs`，并排除 `app.asar` 中冗余的 23.7 MB `node_modules/docx` 多形态构建产物与 `**/*.d.ts`，既解决 32 位 NSIS `makensis` 内存映射瓶颈，又让三模块总安装包体积反向缩减至 **268.02 MB**。

### 1.3 三模块外壳与按需懒加载 `WordHost.tsx`
- **外壳演进（`TitleBar` / `HomePage` / `SaveDialogs` / `App`）**：
  - `TabKind = 'pdf' | 'sheets' | 'word'`（红标 PDF · 绿标表格 · **蓝标文字**），支持三大模块同窗混开、拖拽排序、未保存 `•` 提示与原子保存。
  - 标签栏新增「**文+**」新建空白文档按钮，首页新增「**新建空白文档**」入口，最近文件筛选升级为 **`全部 / PDF / 表格 / 文字`**。
  - 新增 `dialog-word-unsupported` 防误覆盖弹窗，覆盖含审阅修订/批注/公式/SmartArt/文本框/宏的 `.docx` 前强制确认并推荐另存为副本。
- **`src/renderer/src/modules/word/WordHost.tsx`**：
  - 按需懒加载独立 chunk（仅 `1,054 kB` 未压缩），基于 Tiptap 3.35.3（MIT），每文档独立实例、切标签隐藏零销毁、独立撤销历史不误撤销原文。
  - 提供中文操作条、富文本排版工具条（正文/H1–H3、中文字体、加粗/斜体/下划线/删除线、字色、高亮、四向对齐、无序/有序列表、插入 3×3 表格、插入本地图片）、A4 纸张画布、页眉页脚显示与底部实时字数统计。

---

## 2. 自动化测试与合规验收

| 验收项 | 命令 | 结果 |
|---|---|---|
| 许可证闸门 | `npm run licenses` | **PASS**（78 宽松 + 2 白名单 + 46 本平台未安装，0 GPL/AGPL） |
| 第三方许可声明 | `npm run notices` | **PASS**（80 个包 + Tiptap/ProseMirror 补充声明） |
| TypeScript 类型检查 | `npm run typecheck` | **PASS**（node + web 均 0 错误） |
| Vitest 单元 + 集成测试 | `npm test` | **PASS**（**37 文件 / 150 用例全绿**，含新增 `word-io.test.ts` 与 `w1-word-io.test.ts`） |
| Python 校验测试 | `npm run test:py` | **PASS**（44/44 全绿） |
| Playwright Electron E2E | `npx playwright test` | **PASS**（**13/13 全绿**，含 PDF 7 条 + 表格 S1–S5 5 条 + 文字 W1 三模块同窗混开与持久化） |

---

## 3. 安装包体积复核

- 产物：`release/kaijuan-office-1.1.0-alpha.1-setup.exe`
- 体积：**281,043,043 字节（268.02 MB）**
  - 较阶段二收官（`1.0.0-rc.1`，268.04 MB）：**-0.02 MB（负增量！）**，远优于阶段三 ≤ 20 MB 预算。
