# M1b 多文档内存 Spike 记录

> 实测日期：2026-12-09 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0
> 引擎：`@embedpdf/engine` 3.6.0（`runtime: { prefer: 'wasm' }` + `NotoSansHans-Regular.otf` 回退字体）
> 脚本：`npm run m1b:memory`（[multidoc_memory.ts](file:///f:/workSpace/kaijuan-office/spike/m1b/multidoc_memory.ts)，各场景在独立子进程中运行，20 ms 定时 + 每步同步采样进程 RSS，原始输出存 `F:/tmp/kaijuan-m1b-out/multidoc_memory.json`）

## 结论与 M1b 内存策略决定

- **采用简单方案：「后台标签不卸载 + 打开第 8 份文档时温和提示」**（命中 spec §4.2 判据 1：常见场景峰值 960 MB，远低于 2 GB）。
- **极端场景（3 份 246 MB / 520 页大文件）未顶破 2 GB**（峰值 1,202 MB），无需把大文件上限锁死在 1–2 份；补充 6 份压测显示第 4 份（1,667 MB，叠 Chromium 后接近 2 GB）起进入高位、第 6 份引擎自身达 2,172 MB，因此对「≥ 100 MB 大文件同时打开达到 3 份以上」给一句轻量提示即可，不加硬截断复杂度。
- **关闭文档对 OS RSS 的回收极其有限**：WebAssembly 线性内存分配后基本只涨不缩（常见场景关完 9 份后 735 MB、极端场景关完 3 份后 1,181 MB），说明「后台标签定时卸载」本来也几乎省不下 OS 内存，不做的决定既简单又务实。

## 实测数字

### 汇总

| 场景 | 同时打开的文档 | 预热基准 RSS | 峰值 RSS | 是否 < 2 GB | 切回跳页渲染耗时 | 关完所有文档后 RSS |
|---|---|---:|---:|---|---:|---:|
| **常见场景**（spec §4.2） | 8 份普通文件（共 16.2 MB / 280 页）+ 1 份 `big-520p.pdf`（246.3 MB / 520 页） | 174 MB | **960 MB** | **是**（余量 1,088 MB） | 10–25 ms | 735 MB |
| **极端场景**（spec §4.2） | 3 份 `big-520p.pdf`（共 738.8 MB / 1,560 页） | 174 MB | **1,202 MB** | **是**（余量 846 MB） | 25–27 ms | 1,181 MB |
| **探底压测**（补充） | 6 份 `big-520p.pdf`（共 1.44 GB / 3,120 页） | 174 MB | **2,172 MB** | **第 6 份超 2 GB** | 23 ms | 1,948 MB |

### 常见场景逐份曲线

| # | 样本 | 体积 | 页数 | 打开 + 渲染耗时 | 本步后 RSS | 累计峰值 RSS |
|---:|---|---:|---:|---:|---:|---:|
| 1 | `wps/contract.pdf` | 67 KB | 3 | 39 ms | 198 MB | 198 MB |
| 2 | `wps/report-table.pdf` | 53 KB | 1 | 11 ms | 194 MB | 198 MB |
| 3 | `wps/slides.pdf` | 76 KB | 3 | 8 ms | 185 MB | 198 MB |
| 4 | `wps/pictures.pdf` | 1.1 MB | 2 | 97 ms | 220 MB | 220 MB |
| 5 | `public/arxiv-attention.pdf` | 2.1 MB | 15 | 60 ms | 201 MB | 220 MB |
| 6 | `public/pdfjs-tracemonkey.pdf` | 1.0 MB | 14 | 158 ms | 213 MB | 220 MB |
| 7 | `public/gov-catalog-2004.pdf` | 338 KB | 70 | 19 ms | 227 MB | 227 MB |
| 8 | `public/nasa-earth-as-art.pdf` | 10.8 MB | 172 | 31 ms | 233 MB | 233 MB |
| 9 | `generated/big-520p.pdf` | 246.3 MB | 520 | 210 ms | **960 MB** | **960 MB** |

注：8 份普通文件全部保持打开仅占 233 MB（较基准 174 MB 仅增 59 MB，平均每份约 7.4 MB）；再加 1 份 246.3 MB 大文件升至 960 MB，即使叠加 Electron 主进程与 Chromium 渲染进程常规开销（约 200–300 MB），总内存仍在 ~1.2 GB 左右，远低于 2 GB 红线。

### 极端场景与探底曲线（每步叠加 1 份 `big-520p.pdf`，渲染第 1 页 + 第 261 页）

| 同时打开份数 | 打开 + 两页渲染耗时 | 本步后 RSS | 累计峰值 RSS |
|---:|---:|---:|---:|
| 1 份（246 MB / 520 页） | 216 ms | 922 MB | 922 MB |
| 2 份（493 MB / 1,040 页） | 194 ms | 917 MB | 1,163 MB |
| 3 份（739 MB / 1,560 页） | 218 ms | 1,175 MB | 1,175 MB（独立 3 份跑出 1,202 MB） |
| 4 份（985 MB / 2,080 页） | 219 ms | 1,667 MB | 1,667 MB |
| 5 份（1.20 GB / 2,600 页） | 242 ms | 1,674 MB | 1,674 MB |
| 6 份（1.44 GB / 3,120 页） | 226 ms | **2,172 MB** | **2,172 MB** |

## 口径说明与 M1b 复核点

- 本次 spike 在 Node 侧以 `{ kind: 'bytes' }` 传入整份 `Uint8Array`（瞬时峰值含 JS 侧缓冲副本，偏保守）；M1b 真实应用走 `kaijuan-file://<token>` 的 `{ kind: 'url' }` 流式读取，不会在主进程与渲染进程之间做整份 IPC 拷贝。
- M1b 落地真实 `<Viewer>`、缩略图虚拟列表和分块 Canvas 缓存后，仍须按 spec §9 M1b 验收第 1 条在真实 Electron 应用里复测单份 `big-520p.pdf` 与多文档的实际总进程树内存。
