# M5 OCR 扫描件离线文字识别与隐形文字层 完成报告

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.6.0-alpha.1-setup.exe`（277,488,742 字节 / **264.6 MB**，含 31.3 MB 离线 OCR 模型与 `qpdf 12.4.3`，因裁掉非 win32-x64 `onnxruntime-node` 原生库反比 M4 缩小 8.3 MB）

## 交付清单对照（设计 §7.5、§8、§9、§10）

| # | 能力 | 结果 | 实现与验证证据 |
|---|---|---|---|
| 1 | **逐页检测已有文字并自动跳过** | **过** | `src/jobs/index.ts`（`runOcr`）+ `src/main/ocr-engine.ts`（`pageHasEmbeddedText`）；逐页先用 PDFium 提取文本，默认跳过已有文字页；全页均有文字时不输出冗余副本并提示「所选页面均已有可搜索文字，无需 OCR 识别」；Playwright E2E 实测二次识别自动跳过 |
| 2 | **内置离线 `PP-OCRv6 small` 300 DPI 中英文识别** | **过** | `tools/ocr/fetch.ts` 固定校验 3 份模型文件（`PP-OCRv6_small_det.ort` / `PP-OCRv6_small_rec.ort` / 18,709 字 `ppocrv6_dict.txt`，合计 31.3 MB）并随包打入 `resources/ocr/`；`OfflineOcrRunner` 直接以本地 `ArrayBuffer` 初始化 `PaddleOcrService`，**零联网**；识别文字绝不写入日志；真实扫描页集成测试实测 PDFium 提取字错误率 **`CER = 0.0031`**（99.69% 字准确率） |
| 3 | **Tesseract 风格无字形隐形文字层（不嵌思源黑体）** | **过** | `src/main/ocr-text-layer.ts` 构造约 430 字节的最小合法无字形 TrueType 字体（`GlyphLessFont`），经 Type0 `Identity-H` + `/CIDToGIDMap` + `/ToUnicode` CMap + `3 Tr` 不可见模式按像素框精准定位写入页面内容流；实测真实扫描页隐形文字层体积增量仅 **`+4.10 KB/页`**（回答设计 §7.5「每页实际多出多少体积未测」），5 页中英文单测增量 < 20 KB，且写入前后渲染 PNG 逐字节完全一致（0 像素改动） |
| 4 | **`onnxruntime-node` 仅打包 Windows x64 原生库** | **过** | `electron-builder.yml` 排除 `darwin` / `linux` / `win32/arm64` 共约 238 MB 未压缩的非目标平台二进制，仅保留 `win32/x64` 并显式加入 `asarUnpack`（含 `sharp` 原生库），保证打包态 `utilityProcess` 正常加载原生 DLL 且总安装包体积反降 |
| 5 | **独立任务进程、实时进度、取消清理与界面入口** | **过** | 「转换」功能区新增「OCR 文字识别」→ `OcrDialog.tsx`：支持页码范围、自动跳过已有文字页开关、实时进度条与取消清理半成品，绝不覆盖源文件（默认 `原名_OCR.pdf` + ` (2)` 去重），完成后支持「打开识别后的 PDF」「打开所在文件夹」 |

## 自动测试与构建结果

- `npm run typecheck`：**0 错**
- `npm test`（Vitest 全量单测 + M2/M3/M4/M5 真实样本集成测试）：**29 文件，117 passed**（0 failed）
- `npm run test:py`（pytest）：**44 passed**
- `npx playwright test`（[smoke.spec.ts](file:///f:/workSpace/kaijuan-office/tests/e2e/smoke.spec.ts)）：**7 passed**（含纯图扫描件离线 OCR → `Ctrl+F` 中文搜索命中 → 二次识别自动跳过）
- `npm run licenses`：**通过**（67 宽松 + 2 白名单 + 47 本平台未装），[THIRD_PARTY_NOTICES.md](file:///f:/workSpace/kaijuan-office/THIRD_PARTY_NOTICES.md) 已补充 `PP-OCRv6 small`（Apache-2.0）模型与来源链接

## 第一期全量里程碑收官总览

至此，设计文档 [2026-12-07-pdf-tool-phase1-design.md](file:///f:/workSpace/kaijuan-office/docs/pdf/plans/2026-12-07-pdf-tool-phase1-design.md) §10 规划的全部 7 个第一期里程碑（**M0 → M1a → M1b → M2 → M3 → M4 → M5**）均已实现、实测验证并合入 `main`。
