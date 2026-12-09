// 快速检测 PDF 是否含数字签名（设计 §6：动了页面结构且原文件带数字签名时保存前弹窗提示）。
// 标准 PDF 数字签名字典必含 `/ByteRange` 且搭配 `/Type /Sig` 或 `/FT /Sig` 或 `/SubFilter /adbe.pkcs7`。
const SIG_BYTERANGE = /\/ByteRange\s*\[/;
const SIG_MARKER = /\/Type\s*\/Sig\b|\/FT\s*\/Sig\b|\/SubFilter\s*\/(?:adbe\.pkcs7|ETSI\.CAdES)/;

export function pdfHasSignature(bytes: Uint8Array): boolean {
  // latin1 1:1 映射字节，无 UTF-8 解码开销也不会破坏 ASCII 关键字
  const latin1 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  return SIG_BYTERANGE.test(latin1) && SIG_MARKER.test(latin1);
}
