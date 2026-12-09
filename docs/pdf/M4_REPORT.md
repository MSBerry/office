# M4 转换、压缩、加密与去密码 完成报告

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.5.0-alpha.1-setup.exe`（286,148,644 字节 / 272.9 MB）

## 交付清单对照（设计 §5、§6、§7.4、§7.5）

| # | 能力 | 结果 | 实现与验证证据 |
|---|---|---|---|
| 1 | **PDF 转图片（独立任务进程 + 可取消）** | **过** | `PdfToImagesDialog.tsx` + `src/jobs/index.ts`（PDFium wasm 配 Noto Sans SC 回退字体）；支持 PNG / JPG、72 / 150 / 300 DPI、页码范围，输出 `原名_001.png` 编号文件并绝不覆盖源文件；E2E 实测 3 页合同导出 3 张 PNG |
| 2 | **图片转 PDF（首页右侧入口 + 任务进程 + 可取消）** | **过** | `ImagesToPdfDialog.tsx` + `src/main/images-to-pdf.ts`（2 条单测）；支持 JPG / PNG / WebP / TIFF 拖拽排序、A4 / Letter / 与图片同大、可调边距、按每张图宽高比自动选横竖版并先读 Buffer 避免 Windows 句柄锁定；界面显式标明「不支持 HEIC」且代码拦截 `.heic`/`.heif` |
| 3 | **PDF 压缩（文档内单文件 + 首页批量压缩）** | **过** | `CompressDialog.tsx` + `src/main/pdf-compress.ts`（2 条单测 + 真实样本集成测试）；轻度 `200/85`、中度 `150/75`（默认）、强力 `100/45`；处理 JPEG 与 8-bit RGB/灰度 Flate 图像，严格跳过 CMYK/Indexed/JBIG2/JP2（`pdfjs-cmykjpeg.pdf` 实测 `recoded = 0`、`skippedColorSpace > 0`）；压完变大或省不到 2% 不输出新文件并提示「这个文件已经没什么可压的」 |
| 4 | **加密与去密码（Apache-2.0 `qpdf 12.4.3`）** | **过** | `ProtectDialog.tsx` + `src/main/qpdf.ts`（2 条单测）+ `tools/qpdf/fetch.ts`（SHA256 固定校验并随包打入 `resources/qpdf/`）；支持打开密码与权限密码、禁止打印/复制/修改、默认 AES-256 及「兼容旧阅读器 AES-128」；界面明示「只设权限密码时，文件内容并没有加密，限制只靠阅读器自觉遵守。」；密码绝不写入日志；独立 `spike/m0/pdfcheck.py` 核对 `leak-markers.pdf` AES-256/128 加密后 **6/6 明文标记 0 泄漏**；E2E 实测「加密 → 打开触发密码框解锁 → 去密码 → 免密打开」全链路 |
| 5 | **功能区与首页入口完整齐备（设计 §5）** | **过** | PDF 功能区齐备全部 5 个标签：`开始 / 批注 / 页面 / 转换 / 保护`；首页右侧「多文件工具」齐备全部 3 个入口：`合并 PDF`、`图片转 PDF`、`批量压缩 PDF` |

## 自动测试与构建结果

- `npm run typecheck`：**0 错**
- `npm test`（Vitest 全量单测 + 真实样本 M2/M3/M4 集成测试）：**27 文件，114 passed**（0 failed）
- `npm run test:py`（pytest）：**44 passed**
- `npx playwright test`（[smoke.spec.ts](file:///f:/workSpace/kaijuan-office/tests/e2e/smoke.spec.ts)）：**6 passed**（27.4 s）
- `npm run licenses`：**通过**（67 宽松 + 2 白名单 + 47 本平台未装），[THIRD_PARTY_NOTICES.md](file:///f:/workSpace/kaijuan-office/THIRD_PARTY_NOTICES.md) 已补充 `qpdf 12.4.3`（Apache-2.0）声明

## 实施中的关键发现与处理

1. **Windows 下 `sharp(filePath)` 文件句柄缓存**：直接传路径给 `sharp` 会让 libvips 短暂锁定原图文件（测试清理临时目录时报 `EPERM`）；改为先 `readFile(filePath)` 读成 `Buffer` 再传 `sharp(buf)`，彻底消除文件锁定。
2. **随包分发 `qpdf 12.4.3`（Apache-2.0）**：`vendor/qpdf/` 列入 `.gitignore` 不污染仓库体积，`tools/qpdf/fetch.ts` 固定版本与 SHA256 自动拉取最小运行集（`qpdf.exe` + `qpdf30.dll` + MSVC 运行库共 10 个文件，约 9 MB 未压缩），打包时经 `electron-builder.yml` `extraResources` 置入 `resources/qpdf/`，主进程通过 `KAIJUAN_QPDF_DIR` 透传给任务进程。
