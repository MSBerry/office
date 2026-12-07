"""明文泄漏检查对 pdf-lib/PDFium 能写出的这些形态只能多报、不能漏报：
漏报会让第 4 项给出「加密没问题」的假结论（这条口径的边界见 pdfcheck.find_plaintext 的注释：
换一套被测库、换成非 Flate 过滤器就要重新核实）。
incr / survive 两组用例的 PDF 都是本文件里用 fitz 现搭的最小样本，不是编的断言。"""
import shutil
import zlib

import fitz

from pdfcheck import cmd_incr, cmd_survive, find_plaintext

M = "KAIJUAN-SECRET-TITLE"


# 钉住最直白的写法：字面量字符串
def test_字面量字符串里的明文能找到():
    assert find_plaintext(b"<< /Title (" + M.encode() + b") >>", [M]) == [M]


# 钉住：大写 <FEFF…> 是 pdf-lib 的 PDFHexString.fromText 的写法（PyMuPDF 对非 Latin-1 文本
# 写的是小写 <feff…>，纯 ASCII 时反而直接写字面量，不走十六进制串）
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


# 钉住 leak-markers.pdf 实际存 BODY 标记的写法：Flate 流里是小写连续十六进制串，不是大写
def test_压缩流里的小写十六进制串也能找到():
    marker = "KAIJUAN-SECRET-BODY"
    hexed = marker.encode().hex().encode()   # 小写，和 leak-markers.pdf 里实测的一致
    body = zlib.compress(b"<" + hexed + b">")
    pdf = b"1 0 obj << /Length %d /Filter /FlateDecode >> stream\n" % len(body) + body + b"\nendstream endobj"
    assert find_plaintext(pdf, [marker]) == [marker]


# 钉住：PDFium 写 stream 关键字后用 \r\n，不是只有 \n；正则是 \r? 不是漏了这一种换行
def test_stream后面是CRLF也能找到():
    body = zlib.compress(b"BT (" + M.encode() + b") Tj ET")
    pdf = b"1 0 obj << /Length %d /Filter /FlateDecode >> stream\r\n" % len(body) + body + b"\r\nendstream endobj"
    assert find_plaintext(pdf, [M]) == [M]


# 钉住：增量更新只追加字节、只改了批注时，Page 对象的 changedKeys 只应该有 Annots 这一个键，
# 别的键（Resources/Parent/Contents…）没理由跟着变——这是判断"签名后只动了批注"的依据
def test_incr_只加批注时改动的键只有Annots(tmp_path):
    original = tmp_path / "original.pdf"
    updated = tmp_path / "updated.pdf"
    doc = fitz.open()
    doc.new_page()
    doc.save(str(original))
    doc.close()

    shutil.copy(original, updated)
    doc2 = fitz.open(str(updated))
    doc2[0].add_freetext_annot(fitz.Rect(72, 300, 400, 340), "hello")
    doc2.saveIncr()
    doc2.close()

    result = cmd_incr(str(original), str(updated))
    assert result["prefixUnchanged"] is True
    types = [o["type"] for o in result["objects"]]
    assert "Annot" in types
    page = next(o for o in result["objects"] if o["type"] == "Page")
    assert page["changedKeys"] == ["Annots"]


# 钉住：survive 要在解密后的正文（这里是元数据）里找标记，不是在加密后的原始字节里找
def test_survive_解密后的元数据里能找到标记(tmp_path):
    path = tmp_path / "enc.pdf"
    marker = "KAIJUAN-SURVIVE-MARK"
    doc = fitz.open()
    doc.new_page()
    doc.set_metadata({"title": marker})
    doc.save(str(path), encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner-x", user_pw="user-x",
              permissions=fitz.PDF_PERM_PRINT)
    doc.close()

    result = cmd_survive(str(path), "user-x", marker, "NOT-THERE-AT-ALL")
    assert result["found"] == [marker]
    assert result["missing"] == ["NOT-THERE-AT-ALL"]
