// M0 各项验证共用的路径、引擎工厂和调用 Python 核对工具的辅助函数。
import { execFileSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';

export const REPO = join(import.meta.dirname, '..', '..');
export const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
export const OUT = process.env.KAIJUAN_M0_OUT ?? 'F:/tmp/kaijuan-m0-out';
export const NOTO_SC = join(REPO, 'node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');

/**
 * 默认配中文回退字体：2026-12-07 探针实测，不配的话不嵌字体的中文整段消失，连方块都不出。
 * 回退字体注册在 key `noto-sc` 下，文本框批注也直接用这个 key 当 fontFamily。
 */
export async function createEngine({ cjkFallback = true }: { cjkFallback?: boolean } = {}) {
  const fallbackFonts = cjkFallback
    ? [{ key: 'noto-sc', familyName: 'Noto Sans SC', data: new Uint8Array(await readFile(NOTO_SC)) }]
    : [];
  // ⚠️ 别去掉 prefer: 'wasm'：3.6.0 的 win32-x64 原生运行时启动就报 last-resort font did not register。
  return localEngine({ runtime: { prefer: 'wasm' }, fallbackFonts });
}

export async function openPdf(engine: any, path: string, password?: string) {
  const bytes = await readFile(path);
  // ⚠️ 密码错也不会让 open() 本身抛：真正抛 DocPasswordRequired 的是后面第一次用文档的操作
  // （比如 pages.list()），调用方校验密码对不对要包住那一步，不能只包这一行。
  return engine.open({ kind: 'bytes', bytes }, { scope: ['*'], password });
}

export async function outDir(...parts: string[]): Promise<string> {
  const dir = join(OUT, ...parts);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** 跑 spike/m0/pdfcheck.py 的一个子命令，读它打到 stdout 的一行 JSON。 */
export function pdfcheck(...args: string[]): any {
  const stdout = execFileSync('python', [join(REPO, 'spike/m0/pdfcheck.py'), ...args],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout);
}

export function toArrayBuffer(buf: Uint8Array): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}
