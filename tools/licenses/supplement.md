# 手工补充的许可声明

自动汇总拿不到的部分，打包时会原样附到 THIRD_PARTY_NOTICES 末尾。

## EmbedPDF wasm 里编进的第三方库

`@embedpdf/engine` 的 wasm 产物里静态编入了 PDFium 及其依赖，但它的 npm 包只附了自己的
Apache-2.0 声明（上游 issue：embedpdf/embed-pdf-viewer#1122）。需要补齐的至少有：
PDFium（BSD-3-Clause）、FreeType（FTL / GPL-2.0 双许可，本项目按 FTL）、
libjpeg-turbo（BSD-3-Clause / IJG）、zlib（Zlib）、libpng（PNG-2）、
OpenJPEG（BSD-2-Clause）、Skia 的部分组件（BSD-3-Clause）。

⚠️ 这一节的清单要在每次升级 `@embedpdf/engine` 后重新核对一遍。

## Noto Sans SC（思源黑体 Noto 版）

`@embedpdf/fonts-sc` 提供，SIL Open Font License 1.1。随安装包分发字体文件本身，
OFL 要求保留版权声明与许可证全文，且不得单独售卖字体。

## libvips 及其 LGPL-3.0+ 依赖（随 sharp 分发）

`@img/sharp-win32-x64` 的原生二进制内含 libvips。按 LGPL-3.0-or-later 的要求：

- 以动态库形式分发，用户可自行替换；
- 必须提供 LGPL-3.0 全文；
- 必须给出 libvips 及其 LGPL 依赖的源码获取途径：https://github.com/libvips/libvips 。

M4 的压缩与图片转 PDF 功能使用它进行本地图像重编码。

## qpdf（随 M4 加密/去密码功能分发）

`qpdf` 12.4.3 Windows x64 二进制运行库，采用 Apache-2.0 许可证，随安装包置于 `resources/qpdf/` 供任务进程离线调用。源码与完整许可声明见：https://github.com/qpdf/qpdf 。

## PaddleOCR 模型（PP-OCRv6 small，随 M5 内置离线分发）

`PP-OCRv6_small_det.ort`、`PP-OCRv6_small_rec.ort` 与 18,709 字词表 `ppocrv6_dict.txt`（共 31.3 MB），基于百度 PaddleOCR（Apache-2.0），经 `ppu-paddle-ocr` 社区转换并随安装包置于 `resources/ocr/` 供完全离线推理。上游模型与许可见：https://github.com/PaddlePaddle/PaddleOCR 与 https://huggingface.co/snowfluke/ppu-paddle-ocr-models 。

## Univer 开源表格引擎（随第二期表格模块打包分发）

`@univerjs/presets` 与 `@univerjs/preset-sheets-*`（1.6.3），由 DreamNum Co., Ltd. 以 Apache-2.0 许可证开源发布，由 Vite 静态打入渲染进程产物供完全离线运行。上游仓库与完整许可声明见：https://github.com/dream-num/univer 。

## Tiptap / ProseMirror 开源文字编辑器（随第三期文字模块打包分发）

`@tiptap/core`、`@tiptap/pm`、`@tiptap/react`、`@tiptap/starter-kit` 及相关官方扩展（3.35.3，底层基于 ProseMirror），均采用 MIT 许可证开源发布，由 Vite 按需懒打包入渲染进程产物供完全离线运行。上游仓库与完整许可声明见：https://github.com/ueberdosis/tiptap 与 https://github.com/ProseMirror/prosemirror 。
