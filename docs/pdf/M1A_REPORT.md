# M1a 工程骨架与发布链路 完成报告

> 实测日期：2026-12-08 ｜ 机型：13th Gen Intel(R) Core(TM) i5-13400，31.7 GB ｜ Microsoft Windows 11 专业版（Build 26300） ｜ Node v24.14.0 ｜ Electron 45.6.1
> 产物：`kaijuan-office-0.1.0-alpha.2-setup.exe`（276,257,378 字节 / 263 MB），
> 发布于 https://github.com/MSBerry/office/releases/tag/v0.1.0-alpha.2

## 验收逐条

| # | 验收项（spec §9） | 结果 | 证据 |
|---|---|---|---|
| 1 | 装到当前用户目录，不要管理员权限 | **过（并补强配置）** | 安装包 manifest 实测 `<requestedExecutionLevel level="asInvoker" uiAccess="false"/>`；以 `/S /currentuser` 静默装入 `C:\Users\admin\AppData\Local\Programs\kaijuan-office`（退出码 0，无 UAC）。另发现 `oneClick: false` + `perMachine: false` 默认 `allowElevation: true`，向导页仍允许选「所有用户」并触发提权写 `HKLM`，已在 `electron-builder.yml` 补 `allowElevation: false` 彻底封堵 |
| 2 | 双击 `.pdf` 路径正确；已开着时不另开进程 | **过** | 实装版 `0.1.0-alpha.2` 依次传入两份含中文路径的 PDF，界面先后显示 `F:\download\metaXring-docs\metaXring上架\AI合成授权相关资料\AI合成\安全评估信息.pdf` 与 `火山引擎授权签章.pdf`，`BrowserWindow.getAllWindows().length === 1`；`kaijuan.log` 记录 `启动参数带来 …安全评估信息.pdf` 与 `第二实例送来 …火山引擎授权签章.pdf`；`file:authorize` + `kaijuan-file://` 跨协议取回 269,655 字节（与磁盘文件字节数完全一致） |
| 3 | `alpha.1` → `alpha.2` 真实跳版 | **过** | 已在 GitHub Releases 发布 Pre-release `v0.1.0-alpha.1`（https://github.com/MSBerry/office/releases/tag/v0.1.0-alpha.1）与 `v0.1.0-alpha.2`。实装 `0.1.0-alpha.1` 启动后界面依次出现 `正在检查更新…` → `发现新版本 0.1.0-alpha.2，正在下载` → `0.1.0-alpha.2 已下载，重启后生效`（因 `.blockmap` 补齐，差分下载仅耗时约 5 秒）；退出自动安装后重开，`F:\Program Files\kaijuan-office\kaijuan-office.exe` 文件版本与界面版本均变为 `0.1.0-alpha.2（预发布）` |
| 4 | `utilityProcess` 里 EmbedPDF wasm 渲染第 1 页 | **过（结清 M0 第 6 项）** | 开发态 `npx electron . --smoke-job` 输出 `{"ok":true,"pageCount":3,"pngBytes":155338,"fontBytes":8364644,"ms":319}` |
| 5 | 塞一个 GPL 依赖 → 打包失败；去掉 → 成功 | **过** | 临时加入 `fake-gpl-probe@1.0.0`（`GPL-3.0-only`）后 `npm run licenses` 退出码 1，输出 `拒绝  fake-gpl-probe@1.0.0  GPL-3.0-only  —— GPL / AGPL 不可用，请更换依赖`；移除后退出码 0，输出 `宽松 66 个，白名单确认 2 个，本平台未安装 47 个` → `许可证闸门通过` |
| 6 | `typecheck` / Vitest / Playwright 全绿 | **过** | `npm run typecheck` 无错；Vitest `9 passed (64 passed)`；pytest `44 passed`；Playwright `2 passed`；`npm run licenses` 通过 |
| 7 | `asar` 内 wasm / Worker 可加载 | **过（无需 `asarUnpack`）** | 实装版 `0.1.0-alpha.2`（`asar: true`，未配置 `asarUnpack`）点击「跑一次任务进程冒烟」输出 `{"ok":true,"pageCount":3,"pngBytes":155338,"fontBytes":8364644,"ms":280}`；字体通过 `KAIJUAN_FONT_DIR` 从 `resources/fonts/NotoSansHans-Regular.otf` 加载 |

## 手测清单结果

| # | 测什么 | 结果 | 说明 |
|---|---|---|---|
| 1 | 双击标题栏空白处最大化 / 还原 | **按钮实测过，OS 鼠标双击留 M1b 复核** | Playwright 测自绘最大化/还原按钮与 `window:state` 双向同步通过；标题栏已设 `-webkit-app-region: drag`（Playwright 合成 DOM `dblclick` 不触发 Windows 非客户区 `WM_NCLBUTTONDBLCLK`，留真机鼠标手势在 M1b 外壳联调时一并复核） |
| 2 | 拖窗口到屏幕左边缘贴靠 | **待真机手势复核** | 需物理鼠标拖拽（同上，留 M1b 外壳联调一并确认） |
| 3 | Win11 悬停最大化按钮出 Snap Layouts | **预期不出（已知代价）** | `frame: false` 自绘按钮默认不触发 Win11 Snap Layouts；M1b 如需支持再切换 `titleBarOverlay` |
| 4 | 高对比度主题下文字与按钮可见 | **待真机主题切换复核** | M1b 外壳正式配色与组件定型后一并测高对比度主题 |
| 5 | 拔掉副屏后窗口回落主屏居中 | **单屏机型，单测覆盖** | 本机为单屏（`1920×1080`），核心回落算法由 `src/main/geometry.test.ts`（7 条单测，含负坐标副屏拔掉回落与只露出几十像素判定）钉死 |
| 6 | 150% / 200% 高 DPI 屏 | **当前屏 100% 缩放，留真机复核** | 本机屏幕 `scaleFactor: 1`（100%），未切换系统缩放 |
| 7 | 断网启动不弹窗，界面显示失败原因 | **过** | 以 `--proxy-server=http://127.0.0.1:1` 模拟断网启动实装 `0.1.0-alpha.2`：`BrowserWindow` 数量为 1（无任何弹窗），界面状态栏显示 `上次检查更新失败：net::ERR_PROXY_CONNECTION_FAILED` |
| 8 | 卸载清除快捷方式并保留 `%APPDATA%\kaijuan-office` 日志与状态 | **过** | 对当前用户安装副本执行静默卸载后，`%LOCALAPPDATA%\Programs\kaijuan-office` 目录已清除，`%APPDATA%\kaijuan-office\logs\kaijuan.log` 与 `state.json` 完整保留 |

## 环境问题与绕过

1. **`@types/react-dom@19.3.1` 不存在**：npm 最高版本为 `19.3.0`，已钉死 `19.3.0`。
2. **TypeScript 7.0.2 移除 `baseUrl`**：`tsconfig.web.json` 去掉 `baseUrl` 并将 `paths` 改为 `./src/...` 相对路径。
3. **`electron-vite 6` 在 `"type": "module"` 下 `preload` 默认出 `.mjs`**：显式给 `preload.build.lib` 加上 `formats: ['cjs']` 后正确产出 `out/preload/index.cjs`。
4. **Electron 45.6.1 取消 `postinstall` 自动下载二进制**：首次 `npm i` 后需运行一次 `node node_modules/electron/install.js` 下载 `dist/electron.exe`。
5. **`app://kaijuan` 跨协议 `fetch('kaijuan-file://...')` 被 CORS 拦截**：`registerSchemesAsPrivileged` 必须为两协议补 `corsEnabled: true`，且 `kaijuan-file://` handler 需对已校验通过的 `initiatorOrigin` 回传 `Access-Control-Allow-Origin` + `Vary: Origin`。
6. **Electron 45 `.d.ts` 未在 `protocol.handle` 的 `Request` 上声明 `initiatorOrigin`**：运行时存在该字段（网页 opaque origin 为 `null`，主进程发起为 `undefined`），代码中显式做类型窄化并拒绝 `null`。
7. **打包后 `utilityProcess` 需传 `KAIJUAN_FONT_DIR`**：`src/main/jobs.ts` 在 `app.isPackaged` 时显式把 `join(process.resourcesPath, 'fonts')` 写入子进程环境，否则任务进程仍按开发态路径找字体。
8. **`electron-builder 26.18.0` 并发上传产生两个同 tag Draft**：发布 `v0.1.0-alpha.1` 与 `v0.1.0-alpha.2` 时均因并发上传 `.exe` 与 `.blockmap` 在 GitHub 生成了两个 Draft（一个含 `.exe` + `latest.yml`，另一个仅含 `.blockmap`）。当前通过删掉仅含 `.blockmap` 的重复 Draft、手工补传 `.blockmap` 后发布绕过；M1b 前建议在发版脚本里先预建单个 Draft Release 再交给 `electron-builder` 上传。
9. **NSIS 向导默认允许提权**：`oneClick: false` + `perMachine: false` 未设 `allowElevation: false` 时，向导页仍允许选「所有用户」写进 `HKLM`（导致后装的 `HKCU` 副本在自动更新时被 `HKLM` 项拖去弹 UAC）。已在 `electron-builder.yml` 补上 `allowElevation: false`。
10. **Vitest 默认会扫 `tests/e2e/*.spec.ts`**：在 `package.json` 的 `test` 脚本加上 `--exclude tests/e2e/**`，E2E 测试也使用独立临时 `--user-data-dir` 避免与本地状态和单实例锁冲突。

## 对后续里程碑的影响

- **M1b 开工前先做 spec §4.2 的多文档内存 spike**（8 份普通文件 + 1 份 `big-520p.pdf`，以及 3 份 `big-520p.pdf`），拍定后台标签是否卸载。
- **`asar` 内加载 `@embedpdf/engine` wasm 已实测通过，无需 `asarUnpack`**；M1b 引入 `@embedpdf/react` 与 Web Worker 渲染后，仍需在打包版里复核一次渲染进程 Worker 能否正常从 `asar` 加载。
- **安装包当前体积 263 MB**：因 M0 的 `onnxruntime-node`、`ppu-paddle-ocr`、`sharp` 等已列在 `dependencies` 里被一并打入（含跨平台或冗余原生库）。M4/M5 打包瘦身时需按设计 §7.5 裁掉非 win32-x64 的原生库。
- **发版脚本优化**：M1b 发 `0.2.0-alpha.1` 前，先用 GitHub API 预建单条 Draft Release（或串行上传），彻底消除 `electron-builder 26` 并发创建双 Draft 的问题。
