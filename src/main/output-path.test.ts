// 输出文件名去重规则单测：绝不覆盖既有文件，重名按 ` (2)`、` (3)` 递增。
import { describe, expect, it } from 'vitest';
import { defaultDerivedPath, sanitizeFilenamePart, uniqueOutputPath } from './output-path.ts';

describe('输出路径与重名编号', () => {
  // 钉住不重名时直接用原名
  it('不重名时返回原路径', () => {
    expect(uniqueOutputPath('C:\\out', '合同_合并', '.pdf', () => false)).toBe('C:\\out\\合同_合并.pdf');
  });

  // 钉住重名时依次加 (2)、(3)
  it('重名时自动追加 (2) 与 (3)', () => {
    const taken = new Set(['C:\\out\\合同_合并.pdf', 'C:\\out\\合同_合并 (2).pdf']);
    expect(uniqueOutputPath('C:\\out', '合同_合并', '.pdf', (p) => taken.has(p))).toBe('C:\\out\\合同_合并 (3).pdf');
  });

  // 钉住派生命名格式「原名_操作.pdf」
  it('从源文件生成「原名_操作.pdf」且自动避重', () => {
    const taken = new Set(['D:\\docs\\报告_提取.pdf']);
    expect(defaultDerivedPath('D:\\docs\\报告.pdf', '提取', (p) => taken.has(p))).toBe('D:\\docs\\报告_提取 (2).pdf');
  });

  // 钉住 Windows 非法文件名字符会被替换，防止书签标题拆分时写盘报错
  it('清洗 Windows 非法文件名字符', () => {
    expect(sanitizeFilenamePart('第1章: 综述/总结?*')).toBe('第1章_ 综述_总结__');
    expect(sanitizeFilenamePart('   ')).toBe('未命名');
  });
});
