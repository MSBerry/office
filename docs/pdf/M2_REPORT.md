# M2 页面整理 + 完整保存语义 完成报告

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.3.0-alpha.1-setup.exe`（280,198,962 字节 / 267.2 MB）

## 交付清单对照（设计 §5、§6、§7.2）

| # | 能力 | 结果 | 实现与验证证据 |
|---|---|---|---|
| 1 | **原子保存（`Ctrl+S`）与另存为（`Ctrl+Shift+S`）** | **过** | `src/main/atomic-write.ts` 同目录临时文件 + `fsync` + `renameSync`；单测钉死无 `.kaijuan-tmp` 残留、外部 `mtimeMs/size` 冲突拦截与 `force` 覆盖、Windows 文件占用（`EBUSY/EPERM`）不破坏原文件；Playwright E2E 实测 `Ctrl+S` 后重开页数持久化 |
| 2 | **增量保存 vs 重写保存 & 数字签名失效提醒** | **过** | 未动页面结构走 `download({ mode: 'incremental' })`，动过页面结构走 `download({ mode: 'rewrite' })`；引擎配置 `signedDocumentPolicy: 'permit'`；真实 PDFium 集成测试验证 `signed.pdf` 增量保存原文件字节前缀 100% 一字未变；E2E 实测旋转 `signed.pdf` 后按 `Ctrl+S` 弹出「保存后原数字签名会失效」确认弹窗 |
| 3 | **未保存指示点、单标签关闭拦截与多文档退出清单** | **过** | `TitleBar.tsx` 在脏标签名前显示 `•` 圆点；`window.ts` 拦截窗口关闭发送 `app:closeRequest`，无脏标签直接 `forceClose`，多文档未保存时弹勾选清单（`QuitChecklistDialog`）；单标签关闭（`×`/中键/`Ctrl+W`）弹「保存 / 不保存 / 取消」（E2E 实测通过） |
| 4 | **崩溃恢复副本（3 分钟定时备份 + 启动恢复横幅）** | **过** | `src/main/recovery.ts` 原子写入 `%APPDATA%/kaijuan-office/recovery/<docId>.{pdf,json}`，保存或放弃关闭后自动清理；`App.tsx` 每 3 分钟自动备份脏文档，启动时扫描遗留副本并展示恢复/丢弃横幅（单测 + IPC 完整覆盖） |
| 5 | **每文档独立撤销 / 重做（`Ctrl+Z` / `Ctrl+Y`）** | **过** | 注册 `@embedpdf/react/history`（`historyPlugin()`），每文档独立撤销栈、切标签不丢失、关文档自动清空；`HistoryDirtyBridge` 同步撤销深度，撤销回上次保存点时自动清脏标（E2E 实测插入空白页 → `Ctrl+Z` 清圆点 → `Ctrl+Y` 恢复圆点） |
| 6 | **页面整理（「页面」功能区 + 缩略图多选/拖拽/右键菜单）** | **过** | `PdfModule.tsx` 新增「页面」功能区标签（顺/逆时针 90°、插入空白页、从其他 PDF 插入、删除页、提取为新文件、拆分文档）；`ThumbnailsPanel.tsx` 支持单击 / `Ctrl+Click` / `Shift+Click` 多选、拖拽调序（支持多选整块拖移）与右键菜单；真实 PDFium 集成测试验证旋转+增删+重排重写保存后重开页数与旋转角一致 |
| 7 | **拆分 PDF（3 种模式，独立任务进程 + 可取消）** | **过** | `src/shared/split-plan.ts` 实现每 N 页 / 页码范围 / 一级书签三种规则（3 条单测）；`src/jobs/index.ts` 在 `utilityProcess` 中执行并回报进度，取消或失败时由子进程与主进程双层清理半成品；绝不覆盖源文件（`原名_拆分_...pdf`，重名自动加 ` (2)`）；E2E 实测 4 页按每 2 页拆出 2 份独立 PDF |
| 8 | **合并 PDF（首页右侧入口 + 独立任务进程 + 可取消）** | **过** | `HomePage.tsx` 新增右侧「多文件工具」卡片 → `MergeDialog.tsx` 支持多选添加、拖拽或上下按钮调序、每文件可选页码范围，默认输出 `原名_合并.pdf`（重名自动 ` (2)`），在 `utilityProcess` 中执行并可取消，完成后支持「打开合并后的文件」「打开所在文件夹」；真实 PDFium 集成测试验证 3 页 + 截取 1-3 页合并重开为 6 页 |

## 自动测试与构建结果

- `npm run typecheck`：0 错
- `npm test`（Vitest 含单测 + 真实 PDFium 样本集成测试）：**18 文件，93 passed**（0 failed；当 `KAIJUAN_SAMPLES` 缺失时仅跳过样本集成测试 4 条并明确列出缺少的文件路径，不依赖样本的 89 条单测全绿）
- `npm run test:py`（pytest）：**44 passed**
- `npm run test:e2e`（Playwright 驱动真实 Electron）：**4 passed**（16.0 s）
- `npm run licenses`：通过（62 宽松 + 2 白名单 + 47 本平台未装），`THIRD_PARTY_NOTICES.md` 已同步生成（64 包）

## 实施中的关键发现与处理

1. **EmbedPDF 3.6.0 `signedDocumentPolicy` 默认值**：默认 `'protect'` 会拒绝改动带数字签名文档的页面结构。在 `src/renderer/src/modules/pdf/engine.ts` 与 `src/jobs/index.ts` 中显式配置 `signedDocumentPolicy: 'permit'`，同时在主进程授权打开阶段通过 `pdfHasSignature` 零拷贝字节预检识别签名文档，在动过页面结构保存前由应用弹窗征得用户确认。
2. **`PageRef` 结构相等性**：EmbedPDF 3.6.0 的 `PageRef` 是 `{ kind: 'objectNumber', objectNumber }` 对象而非原始字符串，比较必须使用 `a.objectNumber === b.objectNumber`（不能用 `===`），且缩略图 React `key` 用 `page.ref.objectNumber` 可在页面拖拽重排/增删后稳定保活。
3. **崩溃恢复自动备份与 `hasUnsavedChanges` 交互**：EmbedPDF `documents.download()` 成功后会将内部 `hasUnsavedChanges` 清回 `false`，因此不能直接把 `doc.hasUnsavedChanges` 当作标签脏标，而由外壳 `TabItem.dirty` + `editDepth / savedDepth` 独立维护，确保每 3 分钟自动写恢复副本不会误清标签圆点 `•`。
4. **大文件签名检测性能**：`pdfHasSignature` 先用 Node `Buffer.includes('/ByteRange')` 做 C++ 字节扫描，无命中直接 O(n) 返回，仅对命中位置前后 4 KB 窗口做正则复核，避免对 246 MB 大 PDF 构造全量 latin1 字符串。
