import { randomBytes } from 'node:crypto';

export interface AuthorizedFiles {
  /** 把一个绝对真实路径加进白名单，返回给渲染进程用的 token。 */
  authorize(realPath: string): string;
  pathFor(token: string): string | undefined;
  revoke(token: string): void;
  revokeAll(): void;
}

/**
 * 渲染进程能读到的文件，只有这张表里的。
 *
 * token 的有效期是「到显式 revoke（文档关闭）或进程退出」，**不是一次性的**：
 * 渲染进程对同一文件会多次取字节（分块渲染、范围请求、重新打开），
 * 一次性 token 会让文件读到一半就失效。
 */
export function createAuthorizedFiles(
  newToken: () => string = () => randomBytes(32).toString('hex'),
): AuthorizedFiles {
  const byToken = new Map<string, string>();
  const byPath = new Map<string, string>();

  return {
    authorize(realPath) {
      const existing = byPath.get(realPath);
      if (existing !== undefined) return existing;
      const token = newToken();
      byToken.set(token, realPath);
      byPath.set(realPath, token);
      return token;
    },
    pathFor(token) {
      return byToken.get(token);
    },
    revoke(token) {
      const path = byToken.get(token);
      if (path === undefined) return;
      byToken.delete(token);
      byPath.delete(path);
    },
    revokeAll() {
      byToken.clear();
      byPath.clear();
    },
  };
}
