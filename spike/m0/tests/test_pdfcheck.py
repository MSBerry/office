"""明文泄漏检查对 pdf-lib/PDFium 能写出的这些形态只能多报、不能漏报：
漏报会让第 4 项给出「加密没问题」的假结论（这条口径的边界见 pdfcheck.find_plaintext 的注释：
换一套被测库、换成非 Flate 过滤器就要重新核实）。
incr / survive 两组用例的 PDF 都是本文件里用 fitz 现搭的最小样本，不是编的断言。"""
import json
import re
import shutil
import zlib

import fitz
import pytest

from pdfcheck import cmd_incr, cmd_incrcheck, cmd_survive, find_plaintext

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


def _base_with_annot(tmp_path):
    """建一份带正文、带一条既有批注的基准文件，供下面几条 incrcheck 用例在它上面做增量更新。
    必须先插入正文：空白页的 /Contents 是 null，没有内容流对象可改写，测不出"篡改内容流"这条。"""
    path = tmp_path / "base.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 200), "original body")
    page.add_freetext_annot(fitz.Rect(72, 100, 300, 140), "existing")
    doc.save(str(path))
    doc.close()
    return path


# 钉住：只追加一条新批注，没碰任何旧对象之外的东西——按规则该放行
def test_incrcheck_只加新批注时放行(tmp_path):
    base = _base_with_annot(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    doc[0].add_freetext_annot(fitz.Rect(72, 300, 400, 340), "new one")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["prefixUnchanged"] is True
    assert result["unexpected"] == []


def _base_with_acroform(tmp_path):
    """建一份基准文件，带正文、带一个已经存在的 AcroForm（Fields 为空）——用来测"往既有
    AcroForm 上加 /DR"这条路径：必须是增量更新改写一个原本就在的对象，不能靠增量更新自己
    现造一个新 AcroForm 来顶替，那测的是 isNew 分支，不是本条规则要盯的"改写现有对象"分支。"""
    path = tmp_path / "base_acro.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 200), "original body")
    page.add_freetext_annot(fitz.Rect(72, 100, 300, 140), "existing")
    cat = doc.pdf_catalog()
    acro_xref = doc.get_new_xref()
    doc.update_object(acro_xref, "<< /Fields [] >>")
    doc.xref_set_key(cat, "AcroForm", f"{acro_xref} 0 R")
    doc.save(str(path))
    doc.close()
    return path, acro_xref


# 钉住：往一个增量更新之前就已经存在的 AcroForm 上加 /DR（EmbedPDF 真实增量存档里的连带改动，
# 2026-12-07 用 pdfjs-form_two_pages 的原文件/增量对实测过）——该放行，不能把 AcroForm 被
# 改写本身当成意外
def test_incrcheck_往既有AcroForm加DR时放行(tmp_path):
    base, acro_xref = _base_with_acroform(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    doc.xref_set_key(acro_xref, "DR", "<< /Font << >> >>")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] == []


# 钉住：NeedAppearances 不在允许清单里——置这个位会让阅读器拿 /V 现算外观流、不再信已存的
# 外观流，是影子攻击的常见杠杆，哪怕是对着一个本来就存在的 AcroForm 改，也该被标出来
def test_incrcheck_置既有AcroForm的NeedAppearances会被标出(tmp_path):
    base, acro_xref = _base_with_acroform(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    doc.xref_set_key(acro_xref, "NeedAppearances", "true")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(acro_xref) in u for u in result["unexpected"])


# 钉住：篡改——改写一条既有批注的 /Contents，批注不在"允许改的键"清单里，该被标出来
def test_incrcheck_篡改既有批注的Contents会被标出(tmp_path):
    base = _base_with_annot(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    annot = next(doc[0].annots())
    doc.xref_set_key(annot.xref, "Contents", "(tampered)")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(annot.xref) in u for u in result["unexpected"])


# 钉住：篡改——清空页面 /Annots，既有批注被整条摘掉，annotsRemoved 非空该被标出
def test_incrcheck_清空页面Annots会被标出(tmp_path):
    base = _base_with_annot(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    page_xref = doc[0].xref
    doc.xref_set_key(page_xref, "Annots", "[]")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(page_xref) in u for u in result["unexpected"])


# 钉住：篡改——增量更新凭空新增一个孤立的 /Type /Sig 对象（谁都没引用它），_NEW_FORBIDDEN_TYPES
# 该拦住——合规的增量更新不会在第一次签名之外再造签名对象
def test_incrcheck_新增孤立Sig对象会被标出(tmp_path):
    base = _base_with_annot(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    sig_xref = doc.get_new_xref()
    doc.update_object(sig_xref, "<< /Type /Sig /Filter /Adobe.PPKLite >>")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(sig_xref) in u and "Sig" in u for u in result["unexpected"])


# 钉住：篡改——把既有批注对象整个标成自由号（xref 表项变成 "0000000000 65535 f"）。
# fitz 读这种对象时不抛异常、也不报越界，xref_object 直接返回字面 "null"、xref_get_keys
# 变空列表——不走 cmd_incr 的 deleted 分支（那个分支只接 xref 越界/读取异常的情形），而是落进
# "新旧对象不等→当成被改写"这条通用路径，changedKeys 显示旧对象的每个键都"消失"了。两条路径
# 殊途同归：只要结果进了 unexpected 就算过，不强求具体用哪种 label。
def test_incrcheck_既有对象被标成自由号会被标出(tmp_path):
    base = _base_with_annot(tmp_path)
    doc = fitz.open(str(base))
    annot_xref = next(doc[0].annots()).xref
    doc.close()

    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc2 = fitz.open(str(updated))
    doc2._deleteObject(annot_xref)
    doc2.saveIncr()
    doc2.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(annot_xref) in u for u in result["unexpected"])


# 钉住：incr/incrcheck 碰到加密文件不该抛裸 traceback 把 stdout 搞花——传两份未认证密码就能
# 打开的加密文件进去，该打一行 JSON 错误、退出码 2，而不是让 fitz 读 xref 时炸出未接的异常
def test_incr_碰到加密文件给出JSON错误而不是抛异常(tmp_path, capsys):
    path = tmp_path / "encrypted.pdf"
    doc = fitz.open()
    doc.new_page()
    doc.save(str(path), encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="user")
    doc.close()

    with pytest.raises(SystemExit) as exc_info:
        cmd_incr(str(path), str(path))
    assert exc_info.value.code == 2

    out = json.loads(capsys.readouterr().out)
    assert "已加密" in out["error"]
    assert str(path) in out["error"]


# 钉住：篡改——改写页面内容流本身（正文），streamChanged 该被标出，不能被当成普通 Page 改动放过
def test_incrcheck_篡改内容流会被标出(tmp_path):
    base = _base_with_annot(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    page = doc[0]
    kind, value = doc.xref_get_key(page.xref, "Contents")
    # /Contents 可能是单个 xref 引用，也可能是多个内容流的数组（PyMuPDF 把插入的正文和页面
    # 自带内容分开存）——两种形态都要能拿到第一个内容流的 xref，不只钉死其中一种写法
    if kind == "xref":
        content_xref = int(value.split()[0])
    else:
        content_xref = int(re.findall(r"(\d+) 0 R", value)[0])
    doc.update_stream(content_xref, b"BT /helv 14 Tf (tampered content) Tj ET")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(content_xref) in u for u in result["unexpected"])


# 对象流里改批注这条路径（item 4a）测不了：fitz 的 saveIncr() 不接受任何参数，重写一个既有
# 对象时永远把新内容写成顶层的 "N G obj"（已用 use_objstms=1 建底、saveIncr 重写一条既有批注
# 后实测确认：追加段里出现的是 "7 0 obj <</Type/Annot.../Contents(tampered)...>>"，不是
# ObjStm 成员）——换句话说，本仓库范围内没有办法只用 fitz 产出"重写发生在对象流内部"这种文件。
# 这条路径的覆盖落在下面的 smoke 测试上：F:\tmp\kaijuan-review9\signed-objstm-tamper.pdf
# 是用 @cantoo/pdf-lib 的 useObjectStreams 增量保存产出的，真的把改写后的批注打进了新 ObjStm。


def _base_with_indirect_annots(tmp_path):
    """建一份 /Annots 存成独立数组对象（间接引用）的基准文件——PyMuPDF 自己默认写内联数组
    （kind == "array"），要测间接引用这条路径得手动把两条批注的 ref 搬进一个新对象，再让
    Page 的 /Annots 指过去。真实世界的 pdfjs/irs 表单 PDF 都是这么存的，加一条批注就要重写
    整个数组对象。"""
    path = tmp_path / "base_indirect.pdf"
    doc = fitz.open()
    page = doc.new_page()
    a1 = page.add_freetext_annot(fitz.Rect(72, 100, 300, 140), "one")
    a2 = page.add_freetext_annot(fitz.Rect(72, 150, 300, 190), "two")
    page_xref = page.xref
    refs = re.findall(r"(\d+) 0 R", doc.xref_get_key(page_xref, "Annots")[1])
    array_xref = doc.get_new_xref()
    doc.update_object(array_xref, "[" + " ".join(f"{r} 0 R" for r in refs) + "]")
    doc.xref_set_key(page_xref, "Annots", f"{array_xref} 0 R")
    doc.save(str(path))
    doc.close()
    return path, page_xref, array_xref


# 钉住：间接 /Annots 数组只追加一条新引用——哪怕整个数组对象因此被整条重写，只要旧引用集合
# 是新引用集合的子集就该放行（对应 pdfjs-form_two_pages 实测：[15 17 18] → [15 17 18 124]）
def test_incrcheck_间接Annots数组只追加引用时放行(tmp_path):
    base, page_xref, array_xref = _base_with_indirect_annots(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    new_annot_xref = doc.get_new_xref()
    doc.update_object(new_annot_xref,
                       "<< /Type /Annot /Subtype /FreeText /Rect [72 300 300 340] /Contents (three) >>")
    kind, value = doc.xref_get_key(page_xref, "Annots")
    old_refs = re.findall(r"(\d+) 0 R", doc.xref_object(array_xref, compressed=True))
    doc.update_object(array_xref, "[" + " ".join(f"{r} 0 R" for r in old_refs) + f" {new_annot_xref} 0 R]")
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] == []


# 钉住：间接 /Annots 数组里少了一条原有引用——追加专用规则要求旧引用集合是新引用集合的子集，
# 删掉一条就不满足，该被标出来（不能因为"这只是个数组、没对上角色"就放过）
def test_incrcheck_间接Annots数组删掉引用时会被标出(tmp_path):
    base, page_xref, array_xref = _base_with_indirect_annots(tmp_path)
    updated = tmp_path / "updated.pdf"
    shutil.copy(base, updated)
    doc = fitz.open(str(updated))
    old_refs = re.findall(r"(\d+) 0 R", doc.xref_object(array_xref, compressed=True))
    doc.update_object(array_xref, f"[{old_refs[0]} 0 R]")   # 丢掉第二条引用
    doc.saveIncr()
    doc.close()

    result = cmd_incrcheck(str(base), str(updated))
    assert result["unexpected"] != []
    assert any(str(array_xref) in u for u in result["unexpected"])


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
