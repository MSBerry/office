import { net, protocol } from 'electron';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AuthorizedFiles } from './authorized-files.ts';

export const APP_SCHEME = 'app';
export const FILE_SCHEME = 'kaijuan-file';
/** 生产环境下渲染进程的 origin。kaijuan-file:// 的授权判断只认它。 */
export const RENDERER_ORIGIN = `${APP_SCHEME}://kaijuan`;

export const CSP = [
  "default-src 'self' app:",
  // ⚠️ 少了 wasm-unsafe-eval，PDFium wasm 编译不过，M1b 直接打不开文件
  "script-src 'self' app: blob: 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: kaijuan-file:",
  "connect-src 'self' app: kaijuan-file: data: blob:",
  "worker-src 'self' app: blob:",
  "object-src 'none'",
  "frame-src 'none'",
].join('; ');

/**
 * 必须在 app ready 之前调用，而且只能调一次（Electron 的硬要求）。
 * standard 让相对路径子资源能解析；supportFetchAPI + stream 让 EmbedPDF 能 fetch 并流式读。
 */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
    { scheme: FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  ]);
}

/** 把 app:// 的路径映射到渲染产物目录里的真实文件。往上穿越就返回 undefined。 */
export function resolveAppAsset(rendererDir: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined; // 坏的百分号编码
  }
  const target = resolve(join(rendererDir, decoded === '/' ? 'index.html' : decoded));
  const rel = relative(rendererDir, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return undefined;
  return target;
}

/** kaijuan-file://<token> —— token 在 host 位，路径段一概不认。 */
export function resolveFileToken(url: string): string | undefined {
  const parsed = new URL(url);
  if (parsed.hostname === '') return undefined;
  if (parsed.pathname !== '' && parsed.pathname !== '/') return undefined;
  return parsed.hostname;
}

export function handleSchemes(
  rendererDir: string,
  files: AuthorizedFiles,
  allowedOrigins: readonly string[],
): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const target = resolveAppAsset(rendererDir, new URL(request.url).pathname);
    if (target === undefined) return new Response('forbidden', { status: 403 });
    const upstream = await net.fetch(pathToFileURL(target).toString());
    const headers = new Headers(upstream.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(upstream.body, { status: upstream.status, headers });
  });

  protocol.handle(FILE_SCHEME, async (request) => {
    // initiatorOrigin 不受页面控制，referrer 受——授权判断必须用前者（Electron 文档明确说明）。
    // Electron 45 的 .d.ts 仍把参数标成标准 Request，运行时附加的 initiatorOrigin 需显式窄化；
    // 网页发出的 opaque origin 值为 null，同样必须拒绝，只有主进程自身发起的请求为 undefined。
    const origin = (request as Request & { initiatorOrigin?: string | null }).initiatorOrigin;
    if (origin !== undefined && (origin === null || !allowedOrigins.includes(origin))) {
      return new Response('forbidden', { status: 403 });
    }
    const token = resolveFileToken(request.url);
    const path = token === undefined ? undefined : files.pathFor(token);
    if (path === undefined) return new Response('not found', { status: 404 });
    const upstream = await net.fetch(pathToFileURL(path).toString());
    const headers = new Headers(upstream.headers);
    if (origin !== undefined && origin !== null) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Vary', 'Origin');
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  });
}
