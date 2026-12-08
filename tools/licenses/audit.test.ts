// 报告的口径：deny 一律失败且白名单无效；review 只有在白名单里「同名同版本同许可证」才放过。
import { describe, expect, it } from 'vitest';
import { audit } from './audit.ts';

const ENTRY = { reason: '动态链接，已在 notices 里给出源码获取途径', confirmedBy: 'nick', date: '2026-12-08' };

describe('依赖许可证审计', () => {
  // 钉住全宽松时通过
  it('全是宽松许可证就通过', () => {
    const report = audit([{ name: 'a', version: '1.0.0', license: 'MIT', path: 'C:\\n\\a' }], {});
    expect(report.ok).toBe(true);
    expect(report.permissive).toBe(1);
  });

  // 钉住 GPL 一定失败
  it('出现 GPL 就失败', () => {
    const report = audit([{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only', path: 'C:\\n\\bad' }], {});
    expect(report.ok).toBe(false);
    expect(report.denied).toEqual([{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only' }]);
  });

  // 钉住 deny 不能靠白名单放行：真有 GPL 就得换依赖，不是写一行字就算了
  it('白名单救不了 GPL', () => {
    const report = audit(
      [{ name: 'bad', version: '2.0.0', license: 'GPL-3.0-only', path: 'C:\\n\\bad' }],
      { 'bad@2.0.0': { license: 'GPL-3.0-only', ...ENTRY } },
    );
    expect(report.ok).toBe(false);
  });

  // 钉住 license 缺失不能当通过
  it('license 缺失算要人确认', () => {
    const report = audit([{ name: 'x', version: '1.0.0', path: 'C:\\n\\x' }], {});
    expect(report.ok).toBe(false);
    expect(report.needsReview.map((p) => p.name)).toEqual(['x']);
  });

  // 钉住白名单确认过的 LGPL 能过（sharp 的真实情形）
  it('白名单确认过的 LGPL 放过', () => {
    const pkg = { name: '@img/sharp-win32-x64', version: '0.35.6', license: 'Apache-2.0 AND LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { '@img/sharp-win32-x64@0.35.6': { license: pkg.license, ...ENTRY } });
    expect(report.ok).toBe(true);
    expect(report.allowed).toBe(1);
  });

  // 钉住版本一变就要重新确认：升级可能换了许可证
  it('白名单按名字加版本匹配，版本变了要重新确认', () => {
    const pkg = { name: 's', version: '0.36.0', license: 'LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { 's@0.35.6': { license: 'LGPL-3.0-or-later', ...ENTRY } });
    expect(report.ok).toBe(false);
  });

  // 钉住白名单里记的许可证和实际不一致时失效，别让旧确认盖住新情况
  it('白名单记的许可证和实际不一致时失效', () => {
    const pkg = { name: 's', version: '1.0.0', license: 'LGPL-3.0-or-later', path: 'C:\\n\\s' };
    const report = audit([pkg], { 's@1.0.0': { license: 'MIT', ...ENTRY } });
    expect(report.ok).toBe(false);
  });

  // 钉住没装的跨平台可选包不算失败，但要被列出来，别悄悄消失
  it('没装的包记为未安装且不算失败', () => {
    const report = audit([{ name: '@embedpdf/engine-runtime-darwin-x64', version: 'None' }], {});
    expect(report.ok).toBe(true);
    expect(report.notInstalled).toEqual(['@embedpdf/engine-runtime-darwin-x64']);
  });
});
