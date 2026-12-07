"""M0 的独立核对工具：加密有没有漏明文、文件开不开得了、字体嵌没嵌、签名还完不完整。

用 PyMuPDF / pyHanko 核对，不让被测的 cantoo/pdf-lib 和 EmbedPDF 自己验自己。
每个子命令往 stdout 打一行 JSON，给 spike/m0/config.ts 的 pdfcheck() 读。

  leak      <pdf> <标记>...              以明文出现的标记（标记只用 ASCII）
  enc       <pdf> <密码>                 加密方式、要不要密码、密码对不对、页数、批注内容、是否被 MuPDF 修复过
  fonts     <pdf>                        每个字体对象的名字和是否嵌入
  sig       <pdf>                        每个签名是否完整、覆盖范围、DocMDP 是否通过、差异分析细节
  incr      <original.pdf> <updated.pdf> 增量更新追加段里有哪些对象、每个对象改了哪些键
  incrcheck <original.pdf> <updated.pdf> 增量更新里有没有「按规则不该出现」的改动，逐条给原因
  survive   <pdf> <密码> <标记>...        标记解密后在正文里是否还找得到（不是只看 leak 有没有漏）
"""
import json
import logging
import re
import sys
import warnings
import zlib

import fitz

# xref_get_key/xref_object 在碰到自由号或越界号时抛的异常不是同一种：xref_get_key 抛
# pymupdf.mupdf.FzErrorFormat（继承自 FzErrorBase，不是 RuntimeError 的子类——实测
# issubclass(FzErrorFormat, RuntimeError) 为 False，和"FzErrorFormat 是 RuntimeError 子类"
# 的常见说法不一致），越界号则抛 ValueError；xref_object 两种情况都抛 RuntimeError。
# 三个都要接住才行，少一个就会在增量段遇到自由号时把整个子命令炸掉。
_BAD_XREF = (ValueError, RuntimeError, fitz.mupdf.FzErrorBase)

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
            # 只解得开 FlateDecode：pdf-lib 2.11.1 只写这一种流过滤器。2026-12-07 实测 EmbedPDF
            # 3.6.0：字面量只转义 ( ) \ 和 \r，中文写成带 BOM 的 UTF-16BE 原始字节（不是十六进制
            # 串，直接是 \xFE\xFF 加 UTF-16BE 字节塞进一对圆括号里）——下面按 ASCII 标记搜 u16
            # 子串这条结论不受影响，因为原始字节形式本身就含那段 UTF-16BE。换成 ASCII85/LZW/带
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
        "repaired": False,
        "mupdfWarnings": "",
        "aesPlaintextStrings": False,
    }
    if auth_ok:
        result["encryption"] = (doc.metadata or {}).get("encryption")
        # ⚠️ MuPDF 是惰性修复：is_repaired / mupdf_warnings() 只反映"已经被解析过的对象"，读
        # page_count、遍历批注都碰不到 xref 表里其它受损的对象，损坏信号会漏掉（2026-12-07 用
        # lazy-repair.pdf 实测：只读 page_count 和批注时 repaired 恒为 False，把全部 xref 挨个
        # 摸一遍——EmbedPDF 的输出里有约 71 个自由号，用 _BAD_XREF 跳过——之后才变成 True）。
        # 必须等这一遍摸完、确认损坏信号已经暴露出来，才能读 repaired/mupdfWarnings。
        for x in range(1, doc.xref_length()):
            try:
                doc.xref_object(x)
            except _BAD_XREF:
                continue
        result["pageCount"] = doc.page_count
        # ⚠️ 批注内容读得出来不代表这些对象真被加密了：MuPDF 对长度不是 16 的倍数的 AES 字符串
        # 会当成明文直接返回，不会报错也不会提示——是否真加密要拿 annotContents 配合 leak 子命令
        # 一起看。aesPlaintextStrings 是 MuPDF 自己发出的信号：解密 AES 字符串时发现长度不对会
        # 打一条 "invalid string length for aes encryption" 警告，命中就说明这份 AES 文件里混了
        # 没真正加密的明文字符串。
        result["annotContents"] = [a.info.get("content", "") for page in doc for a in page.annots()]
        result["repaired"] = bool(doc.is_repaired)
        warnings_text = fitz.TOOLS.mupdf_warnings()
        result["mupdfWarnings"] = warnings_text
        result["aesPlaintextStrings"] = "invalid string length for aes" in warnings_text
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


def _xref_exists(doc: "fitz.Document", xref: int) -> bool:
    if xref >= doc.xref_length():
        return False
    try:
        doc.xref_object(xref)
        return True
    except _BAD_XREF:
        return False


def _refs_in_array(doc: "fitz.Document", xref: int, key: str) -> set[int]:
    kind, value = doc.xref_get_key(xref, key)
    return set(int(n) for n in re.findall(r"(\d+) 0 R", value)) if kind == "array" else set()


def cmd_incr(original_path: str, updated_path: str) -> dict:
    """列出增量更新追加段里的每个对象，以及它相对原文件改了什么。

    ⚠️ 这里比的是对象的原始值（xref_get_key / xref_stream_raw），不解密：加密文件里的字符串本身
    会带各自的 IV，同一段文本在原文件和新文件里加密出来的密文天然不同，于是每个被改写的旧对象只要
    带字符串就会显得"整个都变了"，changedKeys 对加密文件没有区分度。这个子命令只在未加密文件上用。
    """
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
            objects.append({"xref": xref, "type": "ObjStm", "subtype": None, "isNew": None})
            continue
        if re.search(rb"/Type\s*/XRef\b", header):
            continue   # 增量保存必然会追加一个新的交叉引用流，不是业务对象，不参与审查
        if not _xref_exists(upd_doc, xref):
            continue   # 坏 xref（比如追加段里只是正文里出现的数字，凑巧长得像 "N G obj"）
        info = _xref_type_subtype(upd_doc, xref)
        is_new = not _xref_exists(orig_doc, xref)
        entry = {"xref": xref, **info, "isNew": is_new}
        if not is_new:
            orig_keys = set(orig_doc.xref_get_keys(xref))
            upd_keys = set(upd_doc.xref_get_keys(xref))
            changed = []
            for key in sorted(orig_keys | upd_keys):
                old = orig_doc.xref_get_key(xref, key) if key in orig_keys else None
                new = upd_doc.xref_get_key(xref, key) if key in upd_keys else None
                if old != new:
                    changed.append(key)
            entry["changedKeys"] = changed
            if orig_doc.xref_is_stream(xref) or upd_doc.xref_is_stream(xref):
                entry["streamChanged"] = orig_doc.xref_stream_raw(xref) != upd_doc.xref_stream_raw(xref)
            if info["type"] == "Page":
                entry["annotsRemoved"] = sorted(
                    _refs_in_array(orig_doc, xref, "Annots") - _refs_in_array(upd_doc, xref, "Annots"))
        objects.append(entry)
    orig_doc.close()
    upd_doc.close()
    return {"prefixUnchanged": prefix_unchanged, "objects": objects}


# 新对象里这些类型不该凭空出现：一次合规的增量更新（加批注、补字体、改表单域）不需要再造一份
# Page/Pages/Catalog/Sig，更不会把自己的 ObjStm 混进顶层对象——Sig 只应该在第一次签名时出现，
# 签名之后的增量更新不会再新增签名对象。
_NEW_FORBIDDEN_TYPES = {"Page", "Pages", "Catalog", "Sig", "ObjStm"}

# 旧对象被改写时，按对象角色限定允许变化的键集合；没在这张表里的类型走"任何改写都算意外"。
_REWRITE_ALLOWED_KEYS = {
    "Page": {"Annots"},
    "Catalog": {"AcroForm", "Version"},
}
_ACROFORM_ALLOWED_KEYS = {"DR", "DA", "NeedAppearances"}
_INFO_ALLOWED_KEYS = {"ModDate", "Producer"}


def cmd_incrcheck(original_path: str, updated_path: str) -> dict:
    """审查增量更新追加段是不是「只做了预期内的事」，而不是逐项罗列改了什么（那是 cmd_incr 的活）。

    判断依据完全来自 cmd_incr 的输出，规则见模块级常量 _NEW_FORBIDDEN_TYPES / _REWRITE_ALLOWED_KEYS：
    新对象只要不是 Page/Pages/Catalog/Sig/ObjStm 就放行；旧对象被改写时按角色（Page、AcroForm、
    Catalog、Info）限定允许变的键，流内容变了（streamChanged）或 Page 的 /Annots 少了条目
    （annotsRemoved）一律算意外；没对上任何角色的旧对象只要被改写就算意外（含内容流、既有批注、
    外观流、签名域本身）。
    """
    incr = cmd_incr(original_path, updated_path)
    upd_doc = fitz.open(updated_path)
    acroform_xref = (lambda kind, value: int(value.split()[0]) if kind == "xref" else None)(
        *upd_doc.xref_get_key(upd_doc.pdf_catalog(), "AcroForm"))
    info_xref = (lambda kind, value: int(value.split()[0]) if kind == "xref" else None)(
        *upd_doc.xref_get_key(-1, "Info"))
    upd_doc.close()

    unexpected = []
    for o in incr["objects"]:
        if o["type"] in ("XRef", "ObjStm") and o["isNew"] is None:
            continue   # ObjStm 本身已经在 cmd_incr 里被跳过展开，这里只是双重保险，不单独判断
        if o["isNew"]:
            if o["type"] in _NEW_FORBIDDEN_TYPES:
                unexpected.append(f"new {o['type'] or 'object'} {o['xref']}: 增量更新里不该出现新的 {o['type']}")
            continue

        if o.get("streamChanged"):
            unexpected.append(f"rewritten {o['type'] or 'object'} {o['xref']}: 流内容变了")
            continue

        if o["xref"] == acroform_xref:
            allowed, role = _ACROFORM_ALLOWED_KEYS, "AcroForm"
        elif o["xref"] == info_xref:
            allowed, role = _INFO_ALLOWED_KEYS, "Info"
        else:
            allowed, role = _REWRITE_ALLOWED_KEYS.get(o["type"]), o["type"]

        if allowed is None:
            label = f"{role or 'object'} {o['xref']}"
            changed = ", ".join(o.get("changedKeys", [])) or "未知字段"
            unexpected.append(f"rewritten {label}: {changed} changed")
            continue

        extra = set(o.get("changedKeys", [])) - allowed
        if extra:
            unexpected.append(f"rewritten {role} {o['xref']}: {', '.join(sorted(extra))} changed")
        elif o.get("annotsRemoved"):
            unexpected.append(f"rewritten {role} {o['xref']}: annotsRemoved={o['annotsRemoved']}")

    return {"prefixUnchanged": incr["prefixUnchanged"], "unexpected": unexpected}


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


COMMANDS = {
    "leak": cmd_leak, "enc": cmd_enc, "fonts": cmd_fonts, "sig": cmd_sig,
    "incr": cmd_incr, "incrcheck": cmd_incrcheck, "survive": cmd_survive,
}

if __name__ == "__main__":
    # cryptography 对 pyHanko 还在用的 DSA 相关接口打 CryptographyDeprecationWarning，默认经
    # warnings 模块直冒 stderr（不是 logging，logging 的 ERROR 级别压不住它）。
    warnings.filterwarnings("ignore", message=".*[Dd]eprecat.*")
    print(json.dumps(COMMANDS[sys.argv[1]](*sys.argv[2:])))
