# M3 标注与签名 完成报告

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.4.0-alpha.1-setup.exe`（281,353,731 字节 / 268.3 MB）

## 交付清单对照（设计 §5、§6、§7.3）

| # | 能力 | 结果 | 实现与验证证据 |
|---|---|---|---|
| 1 | **标准 PDF 文字标注与批注工具（「批注」功能区）** | **过** | 启用 `@embedpdf/react/annotation`（`annotationPlugin()` + `<AnnotationLayer />`），功能区标签栏顺序为 `开始 / 批注 / 页面`；支持选中文字后直接加高亮、下划线、删除线，也支持切换工具绘制，并提供便签、文本框、手绘与 5 色快捷切换；普通批注不触发 `structuralDirty`，按 `Ctrl+S` 走 `incremental` 增量保存；真实 PDFium 集成测试验证 `signed.pdf` 增量保存原字节前缀 100% 未变且重开批注仍在 |
| 2 | **右侧批注列表面板** | **过** | `AnnotationsPanel.tsx` 实时汇总文档全部批注（类型徽标 + 页码 + 备注正文），点击任意一条跳页并选中，支持行内编辑备注与删除；Playwright E2E 实测通过 |
| 3 | **签名图案（3 种来源 + 本机保存 + 保存时压平写入页面内容）** | **过** | `SignatureDialog.tsx` 显式明示「这是签名图案，不是带证书的数字签名」；支持手写板、导入图片（`signature-image.ts` 自动去白底 + 紧致裁切，2 条单测）、输入文字生成；本地持久化于 `userData/signatures/`（`signatures.ts`，2 条单测）；放置阶段以可拖动缩放的图章呈现，按 `Ctrl+S` 保存前由自定义工作区插件 `signatureFlattenPlugin` 调用引擎 `annotations.flatten` 永久写入页面内容流；真实 PDFium 集成测试与 Playwright E2E 均验证保存后批注列表清零、不再残留可拖动图章 |
| 4 | **文字水印 & 图片水印（单一共享思源黑体子集）** | **过** | `WatermarkDialog.tsx` + `pdf-content-stamp.ts`（`@cantoo/pdf-lib` + `@cantoo/fontkit@2.0.12` MIT）；文字水印使用内置思源黑体单子集，支持字号、颜色、透明度、角度、平铺/居中与页码范围；图片水印支持 PNG/JPG/WebP/TIFF（非 PNG/JPG 自动经 `sharp` 转 PNG）；实时回载到当前标签并标脏；E2E 实测写入「开卷机密水印」保存重开后 `Ctrl+F` 命中 |
| 5 | **页码（单一共享思源黑体子集）** | **过** | `PageNumberDialog.tsx` + `watermark-layout.ts`（4 条单测）；支持六方位、格式模板（默认「第 {n} 页 共 {total} 页」及 5 种预设）、起始页码、字号、颜色与页码范围；真实 PDFium 集成测试验证 15 页论文同时加中文平铺水印与中文页码体积增量仅 **~55 KB**（远低于 200 KB 闸门，彻底解决 M0 第 3 项逐页压平 ~90 KB/页膨胀问题），且 PDFium 准确提取第 1 页与第 15 页中文文案 |

## 自动测试与构建结果

- `npm run typecheck`：**0 错**
- `npm test`（Vitest 全量单测 + 真实 PDFium M2/M3 样本集成测试）：**23 文件，106 passed**（0 failed；缺少样本目录时仅跳过 2 个样本集成文件并明确打印缺失路径，99 条无样本单测全绿）
- `npm run test:py`（pytest）：**44 passed**
- `npx playwright test`（[smoke.spec.ts](file:///f:/workSpace/kaijuan-office/tests/e2e/smoke.spec.ts)）：**5 passed**（25.5 s）
- `npm run licenses`：**通过**（67 宽松 + 2 白名单 + 47 本平台未装），`THIRD_PARTY_NOTICES.md` 已同步更新（收录 69 包）

## 实施中的关键发现与处理

1. **CFF OpenType（`.otf`）子集化依赖选型**：旧版 `@pdf-lib/fontkit@1.1.1` 在编码 `NotoSansHans-Regular.otf` 时报 `CFFSubset.encode` 空引用错误；切换为 `@cantoo/pdf-lib` 配套的 **`@cantoo/fontkit@2.0.12`（MIT）** 后完美通过，15 页同时写入中文平铺水印与中文页码仅增加 **55 KB** 单一共享字体子集。
2. **自定义工作区插件实现「保存前可拖放、保存后固定」**：编写无状态插件 `signatureFlattenPlugin`（`scope: 'workspace'`），保存流程直接通过 `ctx.documentHandle(tabId)` 枚举并压平 `subject === 'kaijuan:signature'` 的图章批注，既支持当前标签也支持多文档退出清单批量保存后台标签，且视图实时刷新无需整份重载。
3. **批注增量保存边界**：在 `DocumentDirtyBridge` 中区分普通批注（`structural: false`）与签名图案（`structural: true`），确保用户仅做高亮/便签/文本框批注时按 `Ctrl+S` 走增量保存，完整保留原有数字签名。
