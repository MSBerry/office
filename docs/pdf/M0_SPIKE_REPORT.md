# M0 技术验证报告

> 实测日期：2026-12-07 至 2026-12-08 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Windows 11 Pro ｜ Node v24.14.0
> 被测版本：`@embedpdf/engine` 3.6.0（wasm）、`@cantoo/pdf-lib` 2.11.1、`sharp` 0.35.6、`ppu-paddle-ocr` 6.9.0 + `onnxruntime-node` 1.31.1
> 样本：`npm run samples` 从空目录重建，`INDEX.json` 共 38 份；公开样本按 [public_manifest.json](file:///f:/workSpace/kaijuan-office/tools/samples/public_manifest.json) 的 SHA256 固定

## 结论

| # | 项 | 结果 | 一句话 |
|---|---|---|---|
| 1 | 渲染保真 | **过** | 25 份样本共 92 页：90 页非回退样本 0 页标红（最大孤立墨块 1 px）；11 页链接框差异属引擎对 `/Border` 的规范取舍 |
| 2 | 大文件 | **过** | 520 页 / 246.3 MB：首屏 314 ms（≤ 3000 ms）、跳页 25–35 ms（≤ 1000 ms）、峰值内存 914 MB（< 2048 MB） |
| 3 | 中文字体嵌入体积 | **过** | 8 字水印 +90.6 KB、3 页页码 +271.9 KB、200 字段落 +128.8 KB，全部 < 1 MB，渲染无缺字（逐页压平会每页嵌独立子集，M3 需注意） |
| 4 | 加密有没有漏明文 | **不过** | `@cantoo/pdf-lib` 2.11.1 不加密字符串对象：不开对象流漏 5/6 标记，开对象流仍漏 Catalog `/Lang`；M4 加密/解密切退路改用 **qpdf（Apache-2.0）** |
| 5 | 带密码文件改完保存 | **过** | AES-256 / AES-128 / RC4 × 增量 / 重写共 6 组全过（0 明文泄漏、密码与批注均保留）；附带签名文件增量保存 100% 完整且前缀未变 |
| 6 | 子进程里跑 PDFium | **过** | Node `fork` 子进程内完成 3+15=18 页合并、渲染与重写保存（1425 ms），MuPDF 独立校验 18 页且 `repaired: false` |
| 7 | OCR 选型 | **选定 `PP-OCRv6 small`** | 20 页合成件 `meanCer=0.0024`（p95 `0.0075`）、中位耗时 `1642 ms/页`（四者最快）、模型 `31.3 MB`、词表 18,709 字 |
| 8 | 压缩参数 | **三档已定** | 轻度 `200 DPI / q85`、中度 `150 DPI / q75`、强力 `100 DPI / q45`；CMYK 全跳过（0 偏色），160 组 0 失败 |
| 9 | 不嵌字体的中文 | **过** | 配 Noto Sans SC 后两份不嵌字体样本均完整清晰显示（墨迹占比 `0.00114 → 0.01512`，+13.3×），不配则中文整段消失 |

**路线决定：** **继续路线 A（Electron + EmbedPDF 3.6.0 wasm / PDFium）**。

理由：决定路线的第 1 项（渲染保真）和第 2 项（大文件性能）均大幅过关，且第 3、5、6、9 项均已跑通；唯一未通过的第 4 项属于辅助加密库 `@cantoo/pdf-lib` 的缺陷，按既定退路在 M4 将加密/解密切换为 qpdf（Apache-2.0）即可，不影响 PDFium 主引擎与外壳架构。

---

## 逐项记录

### 第 1 项：渲染保真

- **怎么测的**：`npm run m0:render`（先由 [render_embedpdf.ts](file:///f:/workSpace/kaijuan-office/spike/m0/render_embedpdf.ts) 用 EmbedPDF 3.6.0 wasm 按 1.5× 渲染 25 份样本共 92 页，再由 [compare_render.py](file:///f:/workSpace/kaijuan-office/spike/m0/compare_render.py) 与 PyMuPDF 1.24.9 逐页比对局部孤立墨块 `blob`、链接框区域 `linkBlob` 和整页像素比 `ratio`，筛查阈值 `FLAG_BLOB = 8 px`，结果存 `F:/tmp/kaijuan-m0-out/render/result.json`）。
- **原始数字与对照表**：
  - 总样本：25 份（14 份主对照 + 11 份补充样本，覆盖 WPS 办公文档、LaTeX 论文、IRS 表单、政府目录、扫描件、pdf.js 色彩空间/混合模式/注释异常件）；总页数：**92 页**。
  - 非回退样本（90 页）：`flagged = 0`，最大孤立墨块 `maxCleanBlob = 1 px`。

| 样本 | 页 | blob (px) | linkBlob (px) | ratio | 结论 | 描述 |
|---|---:|---:|---:|---:|---|---|
| `wps/sheet.pdf` | 1 | 1 | 0 | 0.00000 | 正常 | 非回退样本中 `blob` 最大的一页，仅为 1 px 抗锯齿边界噪声 |
| `public/gov-catalog-2004.pdf` | 6 | 0 | 0 | 0.00125 | 正常 | 非回退样本中整页 `ratio` 最大的一页，无孤立墨块，无缺字错位 |
| `public/arxiv-attention.pdf` | 2–12（11 页） | 0 | 40–761 | ≤ 0.0004 | 预期差异 | PDFium 绘制 Link 注释 `/Border` 框，MuPDF 不绘制；属规范取舍，非内容缺失（最大为第 10 页 761 px、第 11 页 409 px、第 12 页 387 px） |
| `generated/nonembedded-stsong-ucs2.pdf` | 1 | 37 | 0 | 0.00241 | 归第 9 项 | 故意不嵌字体：EmbedPDF 用 Noto Sans SC、MuPDF 用内置回退字体，字形轮廓差异属预期 |
| `generated/nonembedded-fangsong-gbk.pdf` | 1 | 37 | 0 | 0.00241 | 归第 9 项 | 同上 |

- **判定**：**过**（90 页非回退样本 0 页缺字、缺图或错位）。
- **对设计的影响**：维持路线 A；无需切换 pdf.js。

---

### 第 2 项：大文件性能

- **怎么测的**：`npm run m0:bigfile`（[bigfile.ts](file:///f:/workSpace/kaijuan-office/spike/m0/bigfile.ts) 使用 `render.raw()` 计时，样本 `generated/big-520p.pdf` 共 520 页、258,224,101 字节 / 246.3 MB；[bigfile_mupdf.py](file:///f:/workSpace/kaijuan-office/spike/m0/bigfile_mupdf.py) 同条件跑 MuPDF 原生渲染作参照；结果存 `F:/tmp/kaijuan-m0-out/bigfile/`）。
- **原始数字**：

| 引擎 | 打开 + 第 1 页 (ms) | 跳第 101 页 (ms) | 跳第 261 页 (ms) | 跳第 401 页 (ms) | 跳第 520 页 (ms) | 峰值 RSS (MB) | 过关标准 |
|---|---:|---:|---:|---:|---:|---:|---|
| **EmbedPDF 3.6.0 (wasm)** | **314** | **27** | **25** | **35** | **32** | **914** | 首屏 ≤ 3000 ms，跳页 ≤ 1000 ms，内存 < 2048 MB |
| MuPDF 1.24.9（原生参照） | 81 | 18 | 17 | 18 | 16 | — | 仅作参照 |

- **判定**：**过**（`pass: { first: true, jumps: true, memory: true }`，三项指标均远优于阈值）。
- **对设计的影响**：大文件打开与随机翻页流畅，维持路线 A（Web Worker 运行 PDFium wasm，启动时预热引擎）。

---

### 第 3 项：中文字体嵌入体积

- **怎么测的**：`npm run m0:font`（[font_embed.ts](file:///f:/workSpace/kaijuan-office/spike/m0/font_embed.ts) 在 `wps/contract.pdf` 上用 `noto-sc` 创建文本框批注并压平 `flatten`，与同文件直接 `rewrite` 的基线体积比较，并通过 `pdfcheck fonts` 核对字体表与渲染第 1 页 PNG 人工看图；结果存 `F:/tmp/kaijuan-m0-out/font/result.json`）。
- **原始数字**：

| 场景 | 基线 (B) | 写入后 (B) | 增量 (B) | 增量 (KB) | 新增字体对象 | 过关 (< 1 MB) |
|---|---:|---:|---:|---:|---|---|
| `watermark-8-chars`（首页 8 字水印） | 68,508 | 159,115 | 90,607 | 88.5 KB | 1 份 `NotoSansHans-Regular` Type0 OTF 子集 | **true** |
| `page-numbers-all-pages`（3 页全文页码） | 68,508 | 340,435 | 271,927 | 265.6 KB | **3 份独立** `NotoSansHans-Regular` 子集（每页 1 份） | **true** |
| `paragraph-200-distinct-chars`（200 不重复汉字） | 68,508 | 197,335 | 128,827 | 125.8 KB | 1 份 `NotoSansHans-Regular` Type0 OTF 子集 | **true** |

- **看图核对**：3 张渲染 PNG（`watermark-8-chars-p1.png`、`page-numbers-all-pages-p1.png`、`paragraph-200-distinct-chars-p1.png`）中文均清晰完整，无缺字、无方块。
- **判定**：**过**（确认 PDFium 是子集嵌入，非整库 8 MB 塞入）。
- **对设计的影响**：单页标注/文本框直接用 EmbedPDF `free-text` 没问题；但实测发现**每压平一个批注就会嵌一份独立的 ~90 KB 字体子集**——若是给 100 页文档逐页压平水印或页码，文件可能膨胀 ~9 MB。M3 实现全文档批量水印/页码时，需验证共享字体对象或改由 `@cantoo/pdf-lib` + `fontkit` 写入单一共享子集。

---

### 第 4 项：加密有没有漏掉明文

- **怎么测的**：`npm run m0:encrypt`（[encrypt_leak.ts](file:///f:/workSpace/kaijuan-office/spike/m0/encrypt_leak.ts) 用 `@cantoo/pdf-lib` 2.11.1 对含 6 个 ASCII 标记的 `generated/leak-markers.pdf` 做 `AES-256 / AES-128 × useObjectStreams true/false` 四组加密，调用 `pdfcheck` 的 `leak`、`enc`、`survive` 独立核对；结果存 `F:/tmp/kaijuan-m0-out/encrypt/result.json`）。
- **原始数字**：

| 算法 | 对象流 | 泄漏的明文标记 (`leaked`) | 解密后丢失标记 | MuPDF `aesPlaintextStrings` | MuPDF 告警 | 过关 |
|---|---|---|---|---|---|---|
| AES-256 | `true` | `KAIJUAN-SECRET-LANG`（Catalog `/Lang`） | 无 | `true` | `invalid string length for aes encryption` | **false** |
| AES-256 | `false` | `TITLE`, `AUTHOR`, `NOTE`, `BOOKMARK`, `LANG`（5/6 漏出） | 无 | `true` | 同上（重复 12 次） | **false** |
| AES-128 | `true` | `KAIJUAN-SECRET-LANG`（Catalog `/Lang`） | 无 | `true` | `invalid string length for aes encryption` | **false** |
| AES-128 | `false` | `TITLE`, `AUTHOR`, `NOTE`, `BOOKMARK`, `LANG`（5/6 漏出） | 无 | `true` | 同上（重复 12 次） | **false** |

- **判定**：**不过**（4 组全部失败）。证实 `@cantoo/pdf-lib` 2.11.1 只加密流对象，不加密 PDF 字符串对象；即使开启 `useObjectStreams: true`，凡是不进对象流的对象（Catalog、Page、签名字典等）里的字符串仍为明文。
- **对设计的影响**：**加密与去密码功能不再使用 `@cantoo/pdf-lib`**。按计划退路选定方案二：M4 改为在任务进程里调用 **qpdf（Apache-2.0）** 命令行完成 AES-256 / AES-128 加密与去密码（同时保留许可证闸门合规，且避免「结构自查拒绝对含 `/Lang` 等正常字段的文档加密」的产品伤体验问题）。`@cantoo/pdf-lib` 仅用于压缩阶段的图片流重写。

---

### 第 5 项：带密码文件改完保存（附：签名文件增量保存）

- **怎么测的**：`npm run m0:password`（[password_save.ts](file:///f:/workSpace/kaijuan-office/spike/m0/password_save.ts) 用 EmbedPDF 打开 3 种加密样本，加 `M0-ITEM5-NOTE` 批注后分别按 `incremental` 和 `rewrite` 保存，再由 `pdfcheck` 查密码、批注与 7 个标记是否明文泄漏；附带对 `generated/signed.pdf` 加批注后增量保存，用 `pdfcheck sig` 与 `incrcheck` 核对；结果存 `F:/tmp/kaijuan-m0-out/password/result.json`）。
- **原始数字**：

| 样本 | 保存模式 | 加密算法保留 | `needsPassword` / `authOk` | 新旧批注均在 | `leaked` | `repaired` | 过关 |
|---|---|---|---|---|---|---|---|
| `encrypted-aes256` | `incremental` | Standard V5 R6 256-bit AES | true / true | 是 | `[]` | false | **true** |
| `encrypted-aes256` | `rewrite` | Standard V5 R6 256-bit AES | true / true | 是 | `[]` | false | **true** |
| `encrypted-aes128` | `incremental` | Standard V4 R4 128-bit AES | true / true | 是 | `[]` | false | **true** |
| `encrypted-aes128` | `rewrite` | Standard V4 R4 128-bit AES | true / true | 是 | `[]` | false | **true** |
| `encrypted-rc4` | `incremental` | Standard V2 R3 128-bit RC4 | true / true | 是 | `[]` | false | **true** |
| `encrypted-rc4` | `rewrite` | Standard V2 R3 128-bit RC4 | true / true | 是 | `[]` | false | **true** |

- **签名文件增量保存附带项**：
  - `signatureMissing`: `false`，`field`: `Signature1`，`intact`: `true`，`coverage`: `ENTIRE_REVISION`
  - `prefixUnchanged`: `true`（原字节前缀一字未变），`unexpected`: `[]`（增量段无越界改动），**`pass: true`**
  - 注：`modification: "OTHER"`、`docmdpOk: false` 系 pyHanko 默认策略对加批注的已知行为，不作失败判据。
- **判定**：**过**（6 组加密保存 + 签名增量保存全部通过）。
- **对设计的影响**：已有密码文件编辑保存无需额外重加密退路，直接由 EmbedPDF 处理；设计 §6「只加标注时增量保存不破坏原有数字签名」的前提成立。

---

### 第 6 项：子进程里跑 PDFium

- **怎么测的**：`npm run m0:child`（[child_check.ts](file:///f:/workSpace/kaijuan-office/spike/m0/child_check.ts) 通过 `child_process.fork` 拉起 [child_worker.ts](file:///f:/workSpace/kaijuan-office/spike/m0/child_worker.ts)，在子进程里用 EmbedPDF wasm 合并 `wps/contract.pdf`（3 页）和 `public/arxiv-attention.pdf`（15 页）、渲染末页 PNG 并 `rewrite` 保存，再由 `pdfcheck enc` 核对；结果存 `F:/tmp/kaijuan-m0-out/child/result.json`）。
- **原始数字**：

| 指标 | 实测值 |
|---|---:|
| 合并前页数 (`before`) | 3 |
| 插入文件页数 (`bPages`) | 15 |
| 合并后页数 (`after` / `mergedPagesByMuPDF`) | 18 / 18 |
| 末页 PNG 大小 (`pngBytes`) | 104,751 B |
| 输出 PDF 大小 (`outBytes`) | 2,197,020 B |
| 子进程总耗时 (`ms`) | 1,425 ms |
| MuPDF 修复标志 (`mergedRepaired`) | `false` |

- **判定**：**过**（`pass: true`）。
- **对设计的影响**：任务进程可直接使用 EmbedPDF wasm（显式指定 `runtime: { prefer: 'wasm' }`）做合并、拆分、渲染等页面操作，无需切到 `@cantoo/pdf-lib` 退路；M1 在真实 Electron `utilityProcess` 中做一次冒烟复核即可。

---

### 第 7 项：OCR 模型选型

- **怎么测的**：`npm run m0:ocr`（[ocr_bench.ts](file:///f:/workSpace/kaijuan-office/spike/m0/ocr_bench.ts) 评测 4 个候选模型在 20 页 300 DPI 合成扫描件上的字错误率 [cer.ts](file:///f:/workSpace/kaijuan-office/spike/m0/cer.ts) 与每页耗时，并对真实民国竖排老报 `public/beida-rikan-1924-12-04.pdf` 前 2 页做定性输出；结果存 `F:/tmp/kaijuan-m0-out/ocr/result.json`）。为防止超大模型在纯 CPU 上跑上小时拖死评测，脚本设置了单页 > 45 s 或整组 > 5 min 的提前截断保护并如实记录完成页数。
- **原始数字**：

| 模型 | 词表字数 | 模型体积 | 初始化 (ms) | 完成页数 | `meanCer` | `p95Cer` | `maxCer` | 中位耗时 (ms/页) | 真实竖排旧报 (p1/p2 认出字数) |
|---|---:|---:|---:|---|---:|---:|---:|---:|---|
| **`v6-small`（选定）** | **18,709** | **31.3 MB** | 3,561 | **20/20** | **0.0024** | **0.0075** | **0.0077** | **1,642** | 0 / 1 |
| `v5-mobile` | 18,385 | 21.3 MB | 347 | 20/20 | 0.0164 | 0.0424 | 0.0464 | 2,421 | 0 / 0 |
| `v6-medium` | 18,709 | 138.9 MB | 7,606 | 10/20（提前截断） | 0.0018 | 0.0047 | 0.0047 | 5,187 | 15 / 0 |
| `v5-server` | 18,385 | 171.9 MB | 2,639 | 2/20（提前截断） | 0.0630 | 0.0836 | 0.0836 | 287,091 | 0 / 0 |

- **真实扫描件定性观察**：`beida-rikan-1924-12-04.pdf` 为繁体竖排民国报纸，四个模型在默认横排检测下均几乎无法识别（0–15 字，仅 `v6-medium` 认出报眉中横排的 `(要日本)` 等零星字符），符合预期。
- **判定与选型**：按既定规则（先排除 `meanCer` 高出最优 `0.0018` 超过 `0.02` 的模型，再在剩余候选中选 `medianMsPerPage` 最小者），**选定 `PP-OCRv6 small`（`V6_SMALL_MODEL`）**。它在精度（`0.0024`，比 `v5-mobile` 错字率低近 7 倍）、速度（`1642 ms/页`，四者最快）、词表完整度（18,709 字，优于 `v5` 的 18,385 字，不存在 `v6-tiny` 6900 字丢生僻字问题）和体积（31.3 MB）上全面胜出。
- **对设计的影响**：在设计 §3、§7.5 中锁定内置模型为 `PP-OCRv6 small`（`V6_SMALL_MODEL`），并提示合成扫描件 CER 偏乐观；第一期 OCR 主要面向现代横排中英文扫描件，竖排繁体古籍/老报识别不在保障范围内。

---

### 第 8 项：压缩参数测定

- **怎么测的**：`npm run m0:compress`（[compress.ts](file:///f:/workSpace/kaijuan-office/spike/m0/compress.ts) + [compress_bench.ts](file:///f:/workSpace/kaijuan-office/spike/m0/compress_bench.ts) 对 10 份含图样本 × 16 组 `{ maxDpi, quality }` 跑 160 组重编码并渲染首页对比画质；结果存 `F:/tmp/kaijuan-m0-out/compress/result.csv`）。
- **安全与边界核对**：
  - `public/pdfjs-cmykjpeg.pdf` 全 16 组均为 `recoded = 0, skippedColorSpace = 1`（CMYK 保护完全生效，无偏色风险）。
  - 全部 160 组 `failed = 0`，`firstError = ""`。
  - 本批 10 份样本内嵌图像全部为 `DCTDecode`，`skippedNotDct = 0`、`nonDctImageBytes = 0`（注：现实用户文档里的 Flate 编码 PNG 截图仍留到后续或 M4 扩展）。
- **三档参数表**：

| 档位 | `maxDpi` | `quality` | 10 份总平均压缩比 | 9 份非 CMYK 平均压缩比 | 典型样本表现（原 → 后） | 观感描述 |
|---|---:|---:|---:|---:|---|---|
| **轻度** | **200** | **85** | **0.498** | **0.443** | 6 份生成大图 `0.197`；`wps/pictures` `0.802`；`nasa` `1.000`（原图已优，不重编） | 100% 缩放下与原图看不出差别，适合打印和正式存档 |
| **中度** | **150** | **75** | **0.353** | **0.282** | 6 份生成大图 `0.049`；`wps/pictures` `0.244`；`shanghai-huabao` `0.999` | 屏幕阅读完全清晰，仅放大细看才略有压缩痕迹，推荐默认档 |
| **强力** | **100** | **45** | **0.263** | **0.181** | 6 份生成大图 `0.016`；`wps/pictures` `0.100`；`nasa` `0.837`；`shanghai-huabao` `0.597` | 画面明显变软、小字边缘有轻度 JPEG 蚊噪，但文字与主体轮廓仍可辨，适合邮件/微信发送 |

- **判定**：**三档已定**。
- **对设计的影响**：将上述三档参数写入设计 §7.4；同时确认「压完反而变大就不替换原图 / 不输出新文件」的护栏在 `nasa-earth-as-art.pdf`（81 张高压缩图）上起到了关键作用。

---

### 第 9 项：不嵌字体的中文复核

- **怎么测的**：`npm run m0:nonembedded`（[nonembedded_check.ts](file:///f:/workSpace/kaijuan-office/spike/m0/nonembedded_check.ts) 对手写的两种真实结构不嵌字体样本分别在不配 / 配 Noto Sans SC 回退字体下按 2× 渲染，统计深色像素占比 `inkRatio`、提取文字并保存 4 张对照 PNG；结果存 `F:/tmp/kaijuan-m0-out/nonembedded/result.json`）。
- **原始数字**：

| 样本 | 字体 / CMap | `cjkFallback` | `inkRatio` | 文字提取开头 | 视觉检查 |
|---|---|---|---:|---|---|
| `generated/nonembedded-stsong-ucs2.pdf` | `STSong-Light` + `UniGB-UCS2-H` | `false` | 0.00114 | `关于做好二〇二六年度安全生产工作的通知` | 中文整段消失，仅显示 `010- 12345678 ABC 123` |
| `generated/nonembedded-stsong-ucs2.pdf` | `STSong-Light` + `UniGB-UCS2-H` | `true` | **0.01512** | `关于做好二〇二六年度安全生产工作的通知` | 6 行中文完整清晰，无缺字、无方块 |
| `generated/nonembedded-fangsong-gbk.pdf` | `FangSong_GB2312` + `GBK-EUC-H` | `false` | 0.00114 | `关于做好二〇二六年度安全生产工作的通知` | 中文整段消失，仅显示 `010- 12345678 ABC 123` |
| `generated/nonembedded-fangsong-gbk.pdf` | `FangSong_GB2312` + `GBK-EUC-H` | `true` | **0.01512** | `关于做好二〇二六年度安全生产工作的通知` | 6 行中文完整清晰，无缺字、无方块 |

- **观感判定**：用 Noto Sans SC（黑体）顶替宋体/仿宋阅读清晰、版面整齐，**可以接受**。
- **判定**：**过**。
- **对设计的影响**：`@embedpdf/fonts-sc` 的 Noto Sans SC 必须作为所有 `localEngine()` 实例的必配 `fallbackFonts`。如后续用户强烈希望不嵌字体的宋体/仿宋公文保持衬线体观感，可在 M1 以后增配开源 Noto Serif SC（OFL）。

---

## 环境问题与绕过

1. **EmbedPDF 3.6.0 Windows 原生运行时启动失败**：在 Node 24.14 下报错 `the last-resort font did not register`，所有 Node / 任务进程调用均显式传 `runtime: { prefer: 'wasm' }` 绕过。
2. **PyMuPDF 子集化 Noto OTF 报错**：生成样本时遇到 `Reserved charstring byte` 导致整套 8 MB 字库塞进文件，测试样本生成器改用系统自带 `simhei.ttf`（样本不分发，不涉及许可证问题）。
3. **pyHanko 读取 PyMuPDF 产出文件**：PyMuPDF 产出的 xref 0 号对象代号为 65536，样本签名和核对均使用 `strict=False`。
4. **WPS COM 自动化**：必须使用 `DispatchEx` 并关闭存盘提示、Writer 显式 `Quit(0)`，避免残留进程或弹窗阻塞。
5. **超大 OCR 模型纯 CPU 推理耗时飙升**：`v5-server`（172 MB）与 `v6-medium`（139 MB）在 300 DPI A4 扫描页上出现内存膨胀和单页 45–287 秒飙升，因此在 [ocr_bench.ts](file:///f:/workSpace/kaijuan-office/spike/m0/ocr_bench.ts) 中调整了评测顺序并加入单页 > 45 s / 整组 > 5 min 的保护截断，避免拖垮评测流程。
6. **PyMuPDF stdout 错误输出污染 JSON**：在 [pdfcheck.py](file:///f:/workSpace/kaijuan-office/spike/m0/pdfcheck.py) 入口关闭 `fitz.TOOLS.mupdf_display_errors(False)` 与 pyHanko 冗余日志，防止破坏 Node 侧 `JSON.parse`。

## 已知局限

- 合成扫描件比真实扫描件干净，第 7 项的字错误率（`0.0024`）偏乐观；且默认横排模型不适用于民国繁体竖排旧报。
- 未在公开渠道找到真正「不嵌字体」的现代政府公文 PDF（实测 gov.cn 2004/2023 目录均已嵌宋体子集），第 9 项采用按真实结构手写的两种样本（iText `STSong-Light` 与公文 `FangSong_GB2312`）。
- 第 6 项在 Node `child_process.fork` 子进程中验证，真实 Electron `utilityProcess` 留到 M1 复核。
- 第 8 项按「图片铺满整页」近似估算 DPI，且当前只处理 `DCTDecode`（JPEG）图像；M4 落地时需按内容流放置矩阵逐图计算实际显示 DPI，并视需要补充 Flate（RGB/灰度）图像支持。
