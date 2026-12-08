"""M0 的独立核对工具：加密有没有漏明文、文件开不开得了、字体嵌没嵌、签名还完不完整。

用 PyMuPDF / pyHanko 核对，不让被测的 cantoo/pdf-lib 和 EmbedPDF 自己验自己。
每个子命令往 stdout 打一行 JSON，给 spike/m0/config.ts 的 pdfcheck() 读。

  leak      <pdf> <标记>...              以明文出现的标记（标记只用 ASCII）
  enc       <pdf> <密码>                 加密方式、要不要密码、密码对不对、页数、批注内容、是否被 MuPDF 修复过
  fonts     <pdf>                        每个字体对象的名字和是否嵌入
  sig       <pdf>                        每个签名是否完整、覆盖范围、DocMDP 是否通过、差异分析细节
  incr      <original.pdf> <updated.pdf> 逐个 xref 比较新旧两份文档，哪些对象新增/被删/改了哪些键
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


def _resolve_array_text(doc: "fitz.Document", kind: str, value: str) -> str | None:
    """把 xref_get_key 的 (kind, value) 解成数组的字面文本：kind 可能是 "array"（内联数组，
    value 本身就是 "[15 0 R 17 0 R]"）或 "xref"（间接引用，value 是 "21 0 R"，数组内容要
    再绕到 21 号对象的 xref_object 上才能拿到）。两种都不是就说明这个键根本不是数组，返回 None。"""
    if kind == "array":
        return value
    if kind == "xref":
        target = int(value.split()[0])
        try:
            return doc.xref_object(target, compressed=True)
        except _BAD_XREF:
            return None
    return None


def _refs_in_array(doc: "fitz.Document", xref: int, key: str) -> set[int]:
    kind, value = doc.xref_get_key(xref, key)
    text = _resolve_array_text(doc, kind, value)
    return set(int(n) for n in re.findall(r"(\d+) 0 R", text)) if text is not None else set()


def _annots_array_xref(doc: "fitz.Document", page_xref: int) -> int | None:
    """Page 的 /Annots 如果是间接引用（而不是内联数组），返回那个数组对象自己的 xref；
    内联数组、没有 /Annots 都返回 None——真实世界的 pdfjs/irs 测试样本把 /Annots 存成独立
    对象（修改时整条数组连带被重写），PyMuPDF 自己存的样本大多是内联数组，两种都要能分辨。"""
    kind, value = doc.xref_get_key(page_xref, "Annots")
    return int(value.split()[0]) if kind == "xref" else None


def cmd_incr(original_path: str, updated_path: str) -> dict:
    """列出新旧两份文档里每一个不同的对象（新增、被删、或内容变了），以及改写对象相对原文件
    改了哪些键。

    不按追加段字节扫描：对象流（/Type /ObjStm）成员对象从来不会以字面的 "N G obj" 形式出现
    在追加段字节里（它们被打包压缩进容器流），按字节正则找只能看见容器本身，看不见成员被改了什么
    ——2026-12-07 用 signed-objstm-tamper.pdf 实测验证：cantoo 用 useObjectStreams 增量保存重写
    一条已有批注时，批注的新内容整个被塞进一个新 ObjStm，旧的按字节扫描法对这份文件完全失明。
    改成逐个 xref 比较：fitz 的 xref_object/xref_get_key 本身就会透明展开对象流成员，所以把
    每个 xref（不管它原来是顶层对象还是某个 ObjStm 的成员）在两份文档里分别取值比较，天然就能
    看见对象流内部的改动，不需要自己解流。容器对象（ObjStm、XRef 本身）跳过——不是业务对象，
    它们的成员已经被当成独立 xref 逐个比过了。

    这里比的是对象的原始值，不解密：加密文件里的字符串本身会带各自的 IV，同一段文本在原文件
    和新文件里加密出来的密文天然不同，于是每个被改写的旧对象只要带字符串就会显得"整个都变了"，
    changedKeys 对加密文件没有区分度。这个子命令只在未加密文件上用——传加密文件进来不抛
    traceback，打一行 JSON 错误退出码 2（见下面 needs_pass 检查），不让调用方收到裸 traceback
    混进本该是单行 JSON 的 stdout。
    """
    for p in (original_path, updated_path):
        if fitz.open(p).needs_pass:
            print(json.dumps({"error": f"incr 只用于未加密文件：{p} 已加密"}))
            sys.exit(2)

    with open(original_path, "rb") as f:
        original = f.read()
    with open(updated_path, "rb") as f:
        updated = f.read()
    prefix_unchanged = updated.startswith(original)

    orig_doc = fitz.open(original_path)
    upd_doc = fitz.open(updated_path)

    def snapshot(doc: "fitz.Document", xref: int):
        if xref >= doc.xref_length():
            return None
        try:
            obj = doc.xref_object(xref, compressed=True)
            raw = doc.xref_stream_raw(xref) if doc.xref_is_stream(xref) else None
            return obj, raw
        except _BAD_XREF:
            return None   # 自由号 / 越界号，不是一个真对象

    objects = []
    for xref in range(1, max(orig_doc.xref_length(), upd_doc.xref_length())):
        old, new = snapshot(orig_doc, xref), snapshot(upd_doc, xref)
        if old == new:
            continue   # 没变的对象（绝大多数）：两边字面值相同就不算改动，不管格式化空白
        if new is None:
            objects.append({"xref": xref, "type": None, "subtype": None, "isNew": False, "deleted": True})
            continue
        info = _xref_type_subtype(upd_doc, xref)
        is_new = old is None
        # ⚠️ 只有"新对象本来就是容器"或"旧对象本来就是同一种容器被原样重写"才跳过：别只看
        # 新文档这一侧的 /Type。2026-12-07 用 signed-content-as-XRef.pdf 实测抓到的绕过——
        # 一个普通内容流被改写时顺手把 /Type 改成 /XRef，新文档里看它确实长得像容器，就被当
        # 容器跳过，篡改过的内容原样溜过去了（MuPDF 照样把改过的内容当正文渲染出来，只是
        # xref 表选路没选中它）。只看新文档的 /Type 等于让"自称是什么"替代"原来是什么"。
        if info["type"] in ("ObjStm", "XRef") and (is_new or _xref_type_subtype(orig_doc, xref)["type"] == info["type"]):
            continue   # 容器本身不审：成员对象已经各自以自己的 xref 被比过一遍
        entry = {"xref": xref, **info, "isNew": is_new}
        if not is_new:
            orig_keys = set(orig_doc.xref_get_keys(xref))
            upd_keys = set(upd_doc.xref_get_keys(xref))
            changed = []
            for key in sorted(orig_keys | upd_keys):
                old_v = orig_doc.xref_get_key(xref, key) if key in orig_keys else None
                new_v = upd_doc.xref_get_key(xref, key) if key in upd_keys else None
                if old_v != new_v:
                    changed.append(key)
            entry["changedKeys"] = changed
            entry["streamChanged"] = old[1] != new[1]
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
# **别加回 NeedAppearances**：置这个位会让阅读器在渲染时拿 /V 当场重算外观流、不再信任已存的
# 外观流——这正是"影子攻击"的常见杠杆之一（外观流签的时候是 A，NeedAppearances 一开、/V 改成 B，
# 阅读器显示的就是 B）。2026-12-07 用 EmbedPDF 3 份真实增量存档实测过，没有一份会主动置这个位，
# 放行它找不到实际用途，只会白白开一个口子。
_ACROFORM_ALLOWED_KEYS = {"DR", "DA"}
_INFO_ALLOWED_KEYS = {"ModDate", "Producer"}


def cmd_incrcheck(original_path: str, updated_path: str) -> dict:
    """审查增量更新追加段是不是「只做了预期内的事」，而不是逐项罗列改了什么（那是 cmd_incr 的活）。

    判断依据完全来自 cmd_incr 的输出，规则见模块级常量 _NEW_FORBIDDEN_TYPES / _REWRITE_ALLOWED_KEYS：
    新对象只要不是 Page/Pages/Catalog/Sig/ObjStm 就放行；被删掉的对象（在原文件里有、增量更新后
    变成自由号或越界）一律算意外——合规的增量更新只会追加和重写，不会把已有对象废掉。旧对象被
    改写时按角色（Page、AcroForm、Catalog、Info）限定允许变的键，流内容变了（streamChanged）
    一律算意外；/Annots 存成独立对象（间接引用）时按"只许追加"规则单独判——旧引用集合必须是新
    引用集合的子集，哪怕整条数组因此被整个重写（真实世界 pdfjs/irs 的表单 PDF 都这么存 /Annots，
    加一条批注会连带重写整个数组对象，不能把"数组内容变了"直接当成意外）；没对上任何角色、也不是
    这种 /Annots 数组的旧对象只要被改写就算意外（含内容流、既有批注、外观流、签名域本身）。
    """
    incr = cmd_incr(original_path, updated_path)
    orig_doc = fitz.open(original_path)
    upd_doc = fitz.open(updated_path)
    acroform_xref = (lambda kind, value: int(value.split()[0]) if kind == "xref" else None)(
        *upd_doc.xref_get_key(upd_doc.pdf_catalog(), "AcroForm"))
    info_xref = (lambda kind, value: int(value.split()[0]) if kind == "xref" else None)(
        *upd_doc.xref_get_key(-1, "Info"))
    # 收集"被哪个 Page 的间接 /Annots 引用指着"的数组 xref 集合：改写这类对象时要走追加专用规则，
    # 不能套 _REWRITE_ALLOWED_KEYS——它们本身没有 /Type，匹配不到任何角色。
    annots_array_xrefs = {
        x for page in upd_doc if (x := _annots_array_xref(upd_doc, page.xref)) is not None
    }

    unexpected = []
    for o in incr["objects"]:
        if o.get("deleted"):
            unexpected.append(f"deleted {o['xref']}: 增量更新不该让已有对象变成自由号/越界")
            continue
        if o["isNew"]:
            if o["type"] in _NEW_FORBIDDEN_TYPES:
                unexpected.append(f"new {o['type'] or 'object'} {o['xref']}: 增量更新里不该出现新的 {o['type']}")
            continue

        if o.get("streamChanged"):
            unexpected.append(f"rewritten {o['type'] or 'object'} {o['xref']}: 流内容变了")
            continue

        if o["xref"] in annots_array_xrefs:
            old_refs = set(int(n) for n in re.findall(r"(\d+) 0 R", orig_doc.xref_object(o["xref"], compressed=True)))
            new_refs = set(int(n) for n in re.findall(r"(\d+) 0 R", upd_doc.xref_object(o["xref"], compressed=True)))
            if not old_refs <= new_refs:
                unexpected.append(f"rewritten Annots array {o['xref']}: removed={sorted(old_refs - new_refs)}")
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

    orig_doc.close()
    upd_doc.close()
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
