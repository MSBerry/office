"""M0 的独立核对工具：加密有没有漏明文、文件开不开得了、字体嵌没嵌、签名还完不完整。

用 PyMuPDF / pyHanko 核对，不让被测的 cantoo/pdf-lib 和 EmbedPDF 自己验自己。
每个子命令往 stdout 打一行 JSON，给 spike/m0/config.ts 的 pdfcheck() 读。

  leak    <pdf> <标记>...              以明文出现的标记（标记只用 ASCII）
  enc     <pdf> <密码>                 加密方式、要不要密码、密码对不对、页数、批注内容、是否被 MuPDF 修复过
  fonts   <pdf>                        每个字体对象的名字和是否嵌入
  sig     <pdf>                        每个签名是否完整、覆盖范围、DocMDP 是否通过、差异分析细节
  incr    <original.pdf> <updated.pdf> 增量更新追加段里有哪些对象、Page 对象改了哪些键
  survive <pdf> <密码> <标记>...        标记解密后在正文里是否还找得到（不是只看 leak 有没有漏）
"""
import json
import logging
import re
import sys
import zlib

import fitz

# ⚠️ 2026-12-07 代码评审实测：PyMuPDF 1.24.9 遇到损坏文件会把 "MuPDF error: …" 直接打到 stdout，
# 混进 pdfcheck() 要解析的那一行 JSON 里导致 JSON.parse 炸；pyHanko 验证失败时打的 traceback
# 默认也会经 logging 冒出来。两边都要在分发子命令之前关掉，不能指望调用方自己过滤。
fitz.TOOLS.mupdf_display_errors(False)
logging.getLogger("pyhanko").setLevel(logging.ERROR)
logging.getLogger("pyhanko_certvalidator").setLevel(logging.ERROR)


def find_plaintext(pdf: bytes, markers: list[str]) -> list[str]:
    haystacks = [pdf]
    for m in re.finditer(rb"stream\r?\n", pdf):
        try:
            haystacks.append(zlib.decompressobj().decompress(pdf[m.end():m.end() + 64 * 1024 * 1024]))
        except zlib.error:
            # 只解得开 FlateDecode：pdf-lib 2.11.1 只写这一种流过滤器，PDFium 的字面量字符串只转义
            # ( ) \ \r \n、十六进制串恒为连续大写（均为源码核实，非猜测）。换成 ASCII85/LZW/带
            # predictor 的流会在这里解不开、被当成"加密后解不开"一样放过——换了被测库要重新核实这条。
            continue
    found = []
    for marker in markers:
        raw = marker.encode("latin-1")
        u16 = marker.encode("utf-16-be")
        forms = [raw, u16, raw.hex().encode(), raw.hex().upper().encode(), u16.hex().encode(), u16.hex().upper().encode()]
        if any(form in h for h in haystacks for form in forms):
            found.append(marker)
    return found


def cmd_leak(path: str, *markers: str) -> dict:
    with open(path, "rb") as f:
        return {"found": find_plaintext(f.read(), list(markers))}


def cmd_enc(path: str, password: str) -> dict:
    fitz.TOOLS.reset_mupdf_warnings()
    doc = fitz.open(path)
    needs = bool(doc.needs_pass)
    # authOk 在文件本来就不需要密码时恒为 True，不管传进来的密码是什么——这不代表密码对了，
    # 只代表这份文件没加密码保护，判断要不要密码本身看 needsPassword。
    auth_ok = bool(doc.authenticate(password)) if needs else True
    result = {
        "needsPassword": needs,
        "authOk": auth_ok,
        "encryption": None,
        "pageCount": None,
        "annotContents": [],
        # MuPDF 打开损坏的 xref / 对象会静默修复再给你一份能打开的文档；EmbedPDF/pdf-lib 存出来的
        # 坏文件如果也被这样"修好"，会在这里看不出异样而被当成好文件放过，所以要单独报出来。
        "repaired": bool(doc.is_repaired),
        "mupdfWarnings": fitz.TOOLS.mupdf_warnings(),
    }
    if auth_ok:
        result["encryption"] = (doc.metadata or {}).get("encryption")
        result["pageCount"] = doc.page_count
        # ⚠️ 批注内容读得出来不代表这些对象真被加密了：MuPDF 对长度不是 16 的倍数的 AES 字符串
        # 会当成明文直接返回，不会报错也不会提示——是否真加密要拿 annotContents 配合 leak 子命令
        # 一起看，单看这个字段读出了内容就判定"加密没问题"是本次评审揪出的误判点。
        result["annotContents"] = [a.info.get("content", "") for page in doc for a in page.annots()]
    return result


def cmd_fonts(path: str) -> dict:
    # 按 xref 建键，不按字体名：同名字体一份嵌入一份不嵌入时，按名字会互相覆盖丢掉其中一份。
    seen = {}
    for page in fitz.open(path):
        for xref, ext, ftype, basefont, *_rest in page.get_fonts():
            seen[xref] = {"xref": xref, "name": basefont, "embedded": ext != "n/a", "ext": ext, "type": ftype}
    return {"fonts": [seen[k] for k in sorted(seen)]}


def cmd_sig(path: str) -> dict:
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    with open(path, "rb") as f:
        out = []
        # ⚠️ 别去掉 strict=False：PyMuPDF 把 0 号对象的代号写成 65536（规范要求 65535），
        # signed.pdf 签的正是 PyMuPDF 产出的文件，严格模式读增量链时会报 Illegal generation 65536。
        for s in PdfFileReader(f, strict=False).embedded_signatures:
            st = validate_pdf_signature(s)
            # pyHanko 0.38.2 的默认差异策略不单独上报"只改了批注"这一级（policy_api.py 里这一档
            # 没被用到）：签名后加一个自由文本批注会因为连带替换了 Page 对象，被判成 modification
            # OTHER（SuspiciousModification），和"改了正文"长得一样。docmdp_ok/diff 把判断依据
            # 交回调用方，让"签名后到底动了什么对象"由 incr 子命令去看对象清单自己判断。
            diff = st.diff_result
            out.append({
                "field": s.field_name,
                "intact": st.intact,
                "coverage": st.coverage.name,
                "modification": st.modification_level.name if st.modification_level else None,
                "docmdpOk": st.docmdp_ok,
                "diff": str(diff) if isinstance(diff, Exception) else None,
            })
    return {"signatures": out}


def _xref_type_subtype(doc: "fitz.Document", xref: int) -> dict:
    def name_or_none(key: str) -> str | None:
        kind, value = doc.xref_get_key(xref, key)
        return value.lstrip("/") if kind == "name" else None
    return {"type": name_or_none("Type"), "subtype": name_or_none("Subtype")}


def cmd_incr(original_path: str, updated_path: str) -> dict:
    with open(original_path, "rb") as f:
        original = f.read()
    with open(updated_path, "rb") as f:
        updated = f.read()
    prefix_unchanged = updated.startswith(original)
    appended = updated[len(original):] if prefix_unchanged else updated

    orig_doc = fitz.open(original_path)
    upd_doc = fitz.open(updated_path)
    objects = []
    # 只认追加段里顶层的 "N G obj"：对象流内部的成员对象不会以这种形式出现在字节里，
    # 遍历全部 xref 反而会在对象流成员上触发 "corrupt object stream" 报错（已实测）。
    for m in re.finditer(rb"(\d+)\s+(\d+)\s+obj\b", appended):
        xref = int(m.group(1))
        header = appended[m.start():m.start() + 200]
        if re.search(rb"/Type\s*/ObjStm\b", header):
            # 对象流不展开：真要看里面装的是什么，得先解流再按对象流语法切，超出这个子命令的范围。
            objects.append({"xref": xref, "type": "ObjStm", "subtype": None})
            continue
        try:
            info = _xref_type_subtype(upd_doc, xref)
        except ValueError:
            continue   # 坏 xref（比如追加段里只是正文里出现的数字，凑巧长得像 "N G obj"）
        entry = {"xref": xref, **info}
        if info["type"] == "Page":
            orig_keys = set(orig_doc.xref_get_keys(xref)) if xref < orig_doc.xref_length() else set()
            upd_keys = set(upd_doc.xref_get_keys(xref))
            changed = []
            for key in sorted(orig_keys | upd_keys):
                old = orig_doc.xref_get_key(xref, key) if key in orig_keys else None
                new = upd_doc.xref_get_key(xref, key) if key in upd_keys else None
                if old != new:
                    changed.append(key)
            entry["changedKeys"] = changed
        objects.append(entry)
    orig_doc.close()
    upd_doc.close()
    return {"prefixUnchanged": prefix_unchanged, "objects": objects}


def cmd_survive(path: str, password: str, *markers: str) -> dict:
    doc = fitz.open(path)
    if doc.needs_pass:
        doc.authenticate(password)
    haystacks = []
    meta = doc.metadata or {}
    haystacks.extend(str(v) for v in meta.values() if v)
    haystacks.extend(item[1] for item in doc.get_toc() if len(item) > 1)
    for page in doc:
        haystacks.append(page.get_text())
        for annot in page.annots():
            haystacks.append(annot.info.get("content", ""))
    haystacks.append(doc.xref_object(doc.pdf_catalog()))
    blob = "\n".join(haystacks).encode("utf-8", "ignore")
    found, missing = [], []
    for marker in markers:
        (found if find_plaintext(blob, [marker]) else missing).append(marker)
    return {"found": found, "missing": missing}


COMMANDS = {"leak": cmd_leak, "enc": cmd_enc, "fonts": cmd_fonts, "sig": cmd_sig, "incr": cmd_incr, "survive": cmd_survive}

if __name__ == "__main__":
    print(json.dumps(COMMANDS[sys.argv[1]](*sys.argv[2:])))
