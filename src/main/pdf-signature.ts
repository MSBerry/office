// 快速检测 PDF 是否含数字签名（设计 §6：动了页面结构且原文件带数字签名时保存前弹窗提示）。
// 标准 PDF 数字签名字典必含 `/ByteRange` 且搭配 `/Type /Sig` 或 `/FT /Sig` 或 `/SubFilter /adbe.pkcs7`。
const SIG_BYTERANGE = /\/ByteRange\s*\[/;
const SIG_MARKER = /\/Type\s*\/Sig\b|\/FT\s*\/Sig\b|\/SubFilter\s*\/(?:adbe\.pkcs7|ETSI\.CAdES)/;

export function pdfHasSignature(bytes: Uint8Array): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 快速字节预检：无 /ByteRange 的大文件直接 O(n) C++ 扫描返回 false，避免构造大 latin1 字符串
  if (!buf.includes('/ByteRange')) return false;
  // 只在命中 /ByteRange 的窗口附近正则复核，既精准又零大内存开销
  let pos = 0;
  while ((pos = buf.indexOf('/ByteRange', pos)) !== -1) {
    const start = Math.max(0, pos - 4096);
    const end = Math.min(buf.byteLength, pos + 4096);
    const slice = buf.subarray(start, end).toString('latin1');
    if (SIG_BYTERANGE.test(slice) && SIG_MARKER.test(slice)) return true;
    pos += 10;
  }
  return false;
}
