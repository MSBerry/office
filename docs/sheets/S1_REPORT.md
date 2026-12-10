# S1 外壳多模块解耦 + 表格读写骨架 完成报告

> 实测日期：2026-12-10 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.7.0-alpha.1-setup.exe`（280,538,080 字节 / **267.54 MB**，相比 M5 `0.6.0-alpha.1` 仅增加 **+2.91 MB**，远低于设计 §2 的 25 MB 增量预算）

## 交付清单对照（设计 §4、§5、§6、§9）

| # | 能力 | 结果 | 实现与验证证据 |
|---|---|---|---|
| 1 | **外壳多模块解耦与双类标签混开** | **过** | `src/renderer/src/shell/tabs.ts`、`store.ts`、`TitleBar.tsx`、`HomePage.tsx`、`App.tsx` 扩展 `TabKind = 'pdf' | 'sheets'`；同一窗口支持混开 PDF（红标）与表格（绿标）标签、拖拽排序、独立未保存 `•` 标记与统一退出确认清单；首页新增「新建空白表格」「打开文件」与按类型区分的最近文件徽标 |
| 2 | **新建空白表格与懒加载单实例多 Unit 表格宿主** | **过** | [SheetsHost.tsx](file:///f:/workSpace/kaijuan-office/src/renderer/src/modules/sheets/SheetsHost.tsx) 按 S0 #3 结论采用「单 Univer 实例 + 多 Workbook Unit 切换」+ Vite 动态分包按需加载（纯 PDF 会话零加载成本）；支持首页按钮、标签栏 `+` 与 `Ctrl+N` 新建多份未命名表格、中文原生功能区/公式栏/底部工作表栏与状态栏汇总；收紧 `CommandExecuted` 过滤 + 建表宽限窗口彻底消除假脏标 |
| 3 | **任务进程 `.xlsx` / `.csv` / `.tsv` 读写通道** | **过** | [src/sheets-io/](file:///f:/workSpace/kaijuan-office/src/sheets-io/index.ts)（`@office-kit/xlsx@0.28.0` + `fflate@0.8.3` + `papaparse@5.7.1` + `iconv-lite@0.7.3`）接入 `src/jobs/index.ts`（`sheets-open` / `sheets-serialize`）；`electron.vite.config.ts` 将纯 ESM `@office-kit/xlsx` 打入 `jobs.cjs` 消除 CJS 加载问题；支持多工作表、隐藏状态、标签色、公式与缓存值、合并、冻结、列宽行高、核心样式，以及 GB18030 / UTF-8 BOM / UTF-8 CSV 零乱码往返 |
| 4 | **原子保存、冲突/占用保护与未支持对象防误覆盖** | **过** | 复用主进程 `atomicWriteFile` 与 `SaveDialogs.tsx`：新建未命名表格首次 `Ctrl+S` 走另存为；打开含图表/透视表/宏/切片器/迷你图的 `.xlsx` 时顶部显示提醒条，覆盖保存前弹出 `dialog-sheets-unsupported` 引导「另存为副本（推荐）」；打开真 WPS 加密表/损坏文件明确报错提示 |
| 5 | **文件关联与第三方许可声明** | **过** | `src/main/argv.ts`、`src/main/ipc.ts`、`electron-builder.yml` 新增 `.xlsx` / `.csv` 关联与打开对话框多类型过滤；[supplement.md](file:///f:/workSpace/kaijuan-office/tools/licenses/supplement.md) 与 [THIRD_PARTY_NOTICES.md](file:///f:/workSpace/kaijuan-office/THIRD_PARTY_NOTICES.md) 补充 Univer 1.6.3（Apache-2.0）声明 |

## 自动测试与构建结果

- `npm run licenses`：**通过**（73 宽松 + 2 白名单 + 47 本平台未装），[THIRD_PARTY_NOTICES.md](file:///f:/workSpace/kaijuan-office/THIRD_PARTY_NOTICES.md) 收录 75 个包
- `npm run typecheck`：**0 错**
- `npm test`（Vitest 全量单测 + M2–M5/S1 真实样本集成测试）：**31 文件，124 passed**（0 failed）
- `npx playwright test`（[smoke.spec.ts](file:///f:/workSpace/kaijuan-office/tests/e2e/smoke.spec.ts)）：**8 passed（49.8 s）**（7 条 PDF 全量回归零退化 + 1 条 S1 含图表真 WPS `.xlsx` 防覆盖、新建多表切换与原子保存链路）
- `npm run test:py`（pytest）：**44 passed**
- `npm run build`：产出 `release/kaijuan-office-0.7.0-alpha.1-setup.exe`（267.54 MB，较 `0.6.0-alpha.1` 仅 +2.91 MB）
