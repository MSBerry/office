// app:// 按路径取文件，所以必须堵住穿越；kaijuan-file:// 只认 host 位的 token，
// 路径段一概不认——那样整类穿越问题根本不存在。
import { describe, expect, it } from 'vitest';
import { CSP, resolveAppAsset, resolveFileToken } from './protocol.ts';

const ROOT = 'C:\\app\\out\\renderer';

describe('app:// 取资源', () => {
  // 钉住根路径给首页
  it('根路径给 index.html', () => {
    expect(resolveAppAsset(ROOT, '/')).toBe('C:\\app\\out\\renderer\\index.html');
  });

  // 钉住普通资源
  it('普通资源按相对路径取', () => {
    expect(resolveAppAsset(ROOT, '/assets/main.js')).toBe('C:\\app\\out\\renderer\\assets\\main.js');
  });

  // 钉住穿越被拒：app://kaijuan/../../secret.txt 不能读到 out 外面
  it('往上穿越的路径一律拒绝', () => {
    expect(resolveAppAsset(ROOT, '/../../secret.txt')).toBeUndefined();
    expect(resolveAppAsset(ROOT, '/..%2F..%2Fsecret.txt')).toBeUndefined();
  });

  // 钉住编码后的穿越也要拒：%2e%2e 就是 ..
  it('百分号编码的穿越也拒绝', () => {
    expect(resolveAppAsset(ROOT, '/%2e%2e/%2e%2e/secret.txt')).toBeUndefined();
  });

  // 钉住 CSP 带着 wasm-unsafe-eval：少了它 PDFium wasm 编译不过，M1b 直接打不开文件
  it('CSP 允许 wasm 编译', () => {
    expect(CSP).toContain("'wasm-unsafe-eval'");
    expect(CSP).toContain("object-src 'none'");
  });
});

describe('kaijuan-file:// 取 token', () => {
  // 钉住正常形态：token 在 host 位
  it('token 在 host 位', () => {
    expect(resolveFileToken('kaijuan-file://abc123')).toBe('abc123');
    expect(resolveFileToken('kaijuan-file://abc123/')).toBe('abc123');
  });

  // 钉住带路径段的一律不认：不给穿越留任何入口
  it('带路径段的一律不认', () => {
    expect(resolveFileToken('kaijuan-file://abc123/../../x')).toBeUndefined();
    expect(resolveFileToken('kaijuan-file://abc123/anything')).toBeUndefined();
  });

  // 钉住没有 host 的形态不认
  it('没有 token 不认', () => {
    expect(resolveFileToken('kaijuan-file:///')).toBeUndefined();
  });
});
