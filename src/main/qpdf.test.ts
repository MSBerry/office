// qpdf 加密/去密码参数构造与真实 AES-256 / AES-128 往返单测。
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildEncryptArgs, decryptPdfWithQpdf, encryptPdfWithQpdf, resolveQpdfExecutable } from './qpdf.ts';

describe('qpdf 加密与去密码', () => {
  // 钉住默认走 AES-256、兼容模式走 AES-128 且权限标志映射准确
  it('加密参数默认使用 AES-256，兼容旧阅读器切换 AES-128 并正确设置权限', () => {
    const aes256 = buildEncryptArgs('in.pdf', 'out.pdf', {
      openPassword: 'open1',
      ownerPassword: '',
      compatOldReaders: false,
      forbidPrint: true,
      forbidCopy: true,
      forbidModify: true,
    });
    expect(aes256).toContain('256');
    expect(aes256).toContain('--print=none');
    expect(aes256).toContain('--extract=n');
    expect(aes256).toContain('--modify=none');

    const aes128 = buildEncryptArgs('in.pdf', 'out.pdf', {
      openPassword: '',
      ownerPassword: 'owner1',
      compatOldReaders: true,
      forbidPrint: false,
      forbidCopy: true,
      forbidModify: false,
    });
    expect(aes128).toContain('128');
    expect(aes128).toContain('--use-aes=y');
    expect(aes128).toContain('--print=full');
    expect(aes128).toContain('--extract=n');
  });

  // 钉住真实 qpdf.exe AES-256 加密后明文标题不再泄漏，错密码被拒绝，正确密码可完全解密
  it('真实 qpdf 加密不泄漏明文标记，错密码报错、正确密码成功去密码', async () => {
    let exe: string;
    try {
      exe = resolveQpdfExecutable();
    } catch {
      return;
    }
    if (!existsSync(exe)) return;

    const dir = mkdtempSync(join(tmpdir(), 'kaijuan-qpdf-test-'));
    try {
      const doc = await PDFDocument.create();
      doc.setTitle('KAIJUAN-SECRET-M4-TITLE');
      doc.addPage([595, 842]);
      const srcPath = join(dir, 'src.pdf');
      const encPath = join(dir, 'enc.pdf');
      const decPath = join(dir, 'dec.pdf');
      writeFileSync(srcPath, await doc.save());

      await encryptPdfWithQpdf(srcPath, encPath, {
        openPassword: 'my-secret-pass',
        ownerPassword: 'my-owner-pass',
        compatOldReaders: false,
        forbidPrint: true,
        forbidCopy: true,
        forbidModify: true,
      });

      // M0 第 4 项核心红线：加密后的字节流中不得出现明文标题
      const encRaw = readFileSync(encPath).toString('latin1');
      expect(encRaw.includes('KAIJUAN-SECRET-M4-TITLE')).toBe(false);

      // 错密码必须被清晰拒绝
      await expect(decryptPdfWithQpdf(encPath, decPath, 'wrong-pass')).rejects.toThrow('密码不正确');

      // 正确密码成功去密码且无需密码即可重开
      await decryptPdfWithQpdf(encPath, decPath, 'my-secret-pass');
      const reopened = await PDFDocument.load(readFileSync(decPath));
      expect(reopened.getPageCount()).toBe(1);
      expect(reopened.getTitle()).toBe('KAIJUAN-SECRET-M4-TITLE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
