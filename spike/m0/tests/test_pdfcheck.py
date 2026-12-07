"""明文泄漏检查只能多报、不能漏报：漏报会让第 4 项给出「加密没问题」的假结论。"""
import zlib

from pdfcheck import find_plaintext

M = "KAIJUAN-SECRET-TITLE"


# 钉住最直白的写法：字面量字符串
def test_字面量字符串里的明文能找到():
    assert find_plaintext(b"<< /Title (" + M.encode() + b") >>", [M]) == [M]


# 钉住：PyMuPDF 写元数据常用 <FEFF…> 的 UTF-16 十六进制串，只搜 ASCII 会漏
def test_UTF16十六进制写法也能找到():
    hexed = ("FEFF" + M.encode("utf-16-be").hex().upper()).encode()
    assert find_plaintext(b"<< /Title <" + hexed + b"> >>", [M]) == [M]


# 钉住：对象流 / 内容流是压缩过的，只搜原始字节会漏
def test_压缩流里的明文也能找到():
    body = zlib.compress(b"BT (" + M.encode() + b") Tj ET")
    pdf = b"1 0 obj << /Length %d /Filter /FlateDecode >> stream\n" % len(body) + body + b"\nendstream endobj"
    assert find_plaintext(pdf, [M]) == [M]


# 钉住：没有明文时返回空，别把随机字节误报成泄漏
def test_没有明文时返回空():
    assert find_plaintext(bytes(range(256)) * 100, [M]) == []
