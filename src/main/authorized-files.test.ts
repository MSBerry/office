// 这张表是渲染进程能读到哪些文件的唯一闸门。漏一条就等于把「读任意路径」的能力交了出去。
import { describe, expect, it } from 'vitest';
import { createAuthorizedFiles } from './authorized-files.ts';

// 测试里用可预测的 token，省得断言随机值
function counting(): () => string {
  let n = 0;
  return () => `t${++n}`;
}

describe('文件授权白名单', () => {
  // 钉住默认拒绝：没授权过的 token 一律取不到路径
  it('没授权过的 token 取不到路径', () => {
    expect(createAuthorizedFiles(counting()).pathFor('t1')).toBeUndefined();
  });

  // 钉住正常路径
  it('授权后能用 token 取回路径', () => {
    const files = createAuthorizedFiles(counting());
    const token = files.authorize('C:\\a\\b.pdf');
    expect(files.pathFor(token)).toBe('C:\\a\\b.pdf');
  });

  // 钉住复用：同一文件重复授权不能每次发新 token，否则表随打开次数无限变长
  it('同一路径重复授权复用同一 token', () => {
    const files = createAuthorizedFiles(counting());
    expect(files.authorize('C:\\a.pdf')).toBe(files.authorize('C:\\a.pdf'));
  });

  // 钉住不同文件拿到不同 token
  it('不同路径拿到不同 token', () => {
    const files = createAuthorizedFiles(counting());
    expect(files.authorize('C:\\a.pdf')).not.toBe(files.authorize('C:\\b.pdf'));
  });

  // 钉住吊销：文档关掉后 token 必须立刻失效
  it('吊销后 token 立刻失效', () => {
    const files = createAuthorizedFiles(counting());
    const token = files.authorize('C:\\a.pdf');
    files.revoke(token);
    expect(files.pathFor(token)).toBeUndefined();
  });

  // 钉住吊销后重新授权会拿到新 token，不能把旧 token 又激活
  it('吊销后重新授权拿到新 token', () => {
    const files = createAuthorizedFiles(counting());
    const first = files.authorize('C:\\a.pdf');
    files.revoke(first);
    const second = files.authorize('C:\\a.pdf');
    expect(second).not.toBe(first);
    expect(files.pathFor(first)).toBeUndefined();
    expect(files.pathFor(second)).toBe('C:\\a.pdf');
  });

  // 钉住吊销不存在的 token 不报错
  it('吊销不存在的 token 不报错', () => {
    expect(() => createAuthorizedFiles(counting()).revoke('nope')).not.toThrow();
  });

  // 钉住全部吊销（退出前清表）
  it('全部吊销后都取不到', () => {
    const files = createAuthorizedFiles(counting());
    const a = files.authorize('C:\\a.pdf');
    const b = files.authorize('C:\\b.pdf');
    files.revokeAll();
    expect(files.pathFor(a)).toBeUndefined();
    expect(files.pathFor(b)).toBeUndefined();
  });

  // 钉住真实 token 不可猜：默认实现必须是足够长的随机 hex
  it('默认 token 是 64 位十六进制随机串', () => {
    const token = createAuthorizedFiles().authorize('C:\\a.pdf');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });
});
