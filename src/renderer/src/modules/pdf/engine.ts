// 渲染进程内共享的单一 EmbedPDF 3.6.0 wasm 引擎（运行在 EmbedPDF 默认的 Web Worker 中）。
import { localEngine } from '@embedpdf/engine';
import type { Engine } from '@embedpdf/core';

/**
 * 拉取主进程预授权的思源黑体（Noto Sans SC）并构造共享引擎。
 * ⚠️ 三处硬约定：
 * 1. 必配 Noto Sans SC 回退字体（M0 第 9 项：不配时不嵌字体的中文会整段消失）；
 * 2. 必显式传 runtime: { prefer: 'wasm' }（M0 已知 Windows 原生运行时启动失败）；
 * 3. signedDocumentPolicy: 'permit'（设计 §6：允许对带签名的 PDF 做页面改动，保存前由应用弹窗提醒签名将失效）。
 */
export async function createPdfEngine(fontUrl: string): Promise<Engine> {
  const resp = await fetch(fontUrl);
  if (!resp.ok) throw new Error(`加载中文回退字体失败（HTTP ${resp.status}）`);
  const fontBytes = new Uint8Array(await resp.arrayBuffer());
  return localEngine({
    runtime: { prefer: 'wasm' },
    signedDocumentPolicy: 'permit',
    fallbackFonts: [{ key: 'noto-sc', familyName: 'Noto Sans SC', data: fontBytes }],
  });
}
