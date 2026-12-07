"""M0 的独立核对工具：加密有没有漏明文、文件开不开得了、字体嵌没嵌、签名还完不完整。

用 PyMuPDF / pyHanko 核对，不让被测的 cantoo/pdf-lib 和 EmbedPDF 自己验自己。
每个子命令往 stdout 打一行 JSON，给 spike/m0/config.ts 的 pdfcheck() 读。

  leak  <pdf> <标记>...   以明文出现的标记（标记只用 ASCII）
  enc   <pdf> <密码>      加密方式、要不要密码、密码对不对、页数、批注内容
  fonts <pdf>             每个字体的名字和是否嵌入
  sig   <pdf>             每个签名是否完整、覆盖范围、签名后改动属于哪一级
"""
import json
import re
import sys
import zlib

import fitz


def find_plaintext(pdf: bytes, markers: list[str]) -> list[str]:
    haystacks = [pdf]
    for m in re.finditer(rb"stream\r?\n", pdf):
        try:
            haystacks.append(zlib.decompressobj().decompress(pdf[m.end():m.end() + 64 * 1024 * 1024]))
        except zlib.error:
            continue   # 加密后的流解不开，正是预期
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
    doc = fitz.open(path)
    needs = bool(doc.needs_pass)
    auth_ok = bool(doc.authenticate(password)) if needs else True
    result = {"needsPassword": needs, "authOk": auth_ok, "encryption": None, "pageCount": None, "annotContents": []}
    if auth_ok:
        result["encryption"] = (doc.metadata or {}).get("encryption")
        result["pageCount"] = doc.page_count
        result["annotContents"] = [a.info.get("content", "") for page in doc for a in page.annots()]
    return result


def cmd_fonts(path: str) -> dict:
    seen = {}
    for page in fitz.open(path):
        for _xref, ext, ftype, basefont, *_rest in page.get_fonts():
            seen[basefont] = {"embedded": ext != "n/a", "ext": ext, "type": ftype}
    return {"fonts": [{"name": k, **v} for k, v in sorted(seen.items())]}


def cmd_sig(path: str) -> dict:
    from pyhanko.pdf_utils.reader import PdfFileReader
    from pyhanko.sign.validation import validate_pdf_signature
    with open(path, "rb") as f:
        out = []
        # ⚠️ 别去掉 strict=False：PyMuPDF 把 0 号对象的代号写成 65536（规范要求 65535），
        # signed.pdf 签的正是 PyMuPDF 产出的文件，严格模式读增量链时会报 Illegal generation 65536。
        for s in PdfFileReader(f, strict=False).embedded_signatures:
            st = validate_pdf_signature(s)
            out.append({"field": s.field_name, "intact": st.intact, "coverage": st.coverage.name,
                        "modification": st.modification_level.name if st.modification_level else None})
    return {"signatures": out}


COMMANDS = {"leak": cmd_leak, "enc": cmd_enc, "fonts": cmd_fonts, "sig": cmd_sig}

if __name__ == "__main__":
    print(json.dumps(COMMANDS[sys.argv[1]](*sys.argv[2:])))
