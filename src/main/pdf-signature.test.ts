// 数字签名检测单测：确保带签名的 PDF 会被识别、普通 PDF 不误报。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pdfHasSignature } from './pdf-signature.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';

describe('PDF 数字签名检测', () => {
  // 钉住标准签名字典被检出，普通不含 ByteRange 的 PDF 不误报
  it('识别带 /ByteRange 与 /Type /Sig 的签名结构且不误报普通文档', () => {
    expect(pdfHasSignature(Buffer.from('%PDF-1.7\n<< /Type /Sig /ByteRange [0 10 20 30] >>'))).toBe(true);
    expect(pdfHasSignature(Buffer.from('%PDF-1.7\n<< /Type /Page /Contents 5 0 R >>'))).toBe(false);
  });

  // 钉住真实样本核对（样本不存在时跳过）
  it('真实签名样本与普通合同样本判定准确', () => {
    const signedPath = join(SAMPLES, 'generated', 'signed.pdf');
    const plainPath = join(SAMPLES, 'wps', 'contract.pdf');
    if (!existsSync(signedPath) || !existsSync(plainPath)) return;
    expect(pdfHasSignature(readFileSync(signedPath))).toBe(true);
    expect(pdfHasSignature(readFileSync(plainPath))).toBe(false);
  });
});
