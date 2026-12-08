"""脚本生成类样本：不嵌字体、大文件、带标记的待加密件、加密件、批注、表单、图片稿、合成扫描件。"""
import io
import math

import fitz
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from pypdf import PdfWriter

import paths
from rawpdf import nonembedded_cjk_pdf
from scan import degrade, lines_for_page, render_page

GOV_LINES = [
    "关于做好二〇二六年度安全生产工作的通知",
    "各区县人民政府，市政府各委、办、局：",
    "现将有关事项通知如下，请结合实际认真贯彻执行。",
    "一、提高思想认识，切实落实安全生产主体责任。",
    "二、加强隐患排查，建立问题清单和整改台账。",
    "联系电话：010-12345678 ABC 123",
]

# 第 4 项要在加密结果里找这些标记，所以它们必须真的写进了标题、作者、批注、书签、正文和 Catalog。
# catalog 这一条单独存在的理由要落在被测的 cantoo/pdf-lib 身上：它加密的单位是"流"本身（含
# ObjStm 这种流），但从不加密字符串这种值类型——字符串能不能被保护，纯粹看它是不是恰好活在
# 某个流里面。title/author/note/bookmark 这几类会被 cantoo 收进 ObjStm（流，整体加密），字符串
# 就跟着被保护；Catalog 和 Page 从不被 cantoo 塞进 ObjStm，字符串若直接写在 Catalog 的字典键
# 上（比如 /Lang）就不活在任何流里，不会被这条"加密流"的机制覆盖到——这正是 catalog 标记要测
# 的东西：title/author/note/bookmark 测"该被流覆盖的字符串有没有真的被保护"，catalog 标记测
# 另一半："没被任何流覆盖的字符串是不是真的会被漏成明文"。body 在页面内容流里（2026-12-07
# 实测 leak-markers.pdf：body 是 content stream 里 Tj 的十六进制操作数，作为流内容随页面一起
# 加密），和 catalog 一样不是对象流成员，但 body 活在页面内容流（也是流）里所以仍被保护。
MARKERS = {
    "title": "KAIJUAN-SECRET-TITLE",
    "author": "KAIJUAN-SECRET-AUTHOR",
    "note": "KAIJUAN-SECRET-NOTE",
    "bookmark": "KAIJUAN-SECRET-BOOKMARK",
    "body": "KAIJUAN-SECRET-BODY",
    "catalog": "KAIJUAN-SECRET-LANG",
}
USER_PASSWORD = "user123"
OWNER_PASSWORD = "owner456"

BIG_PAGES = 520
BIG_MIN_BYTES = 200 * 1024 * 1024
SCAN_PAGES = 20


def _cjk_page(doc: fitz.Document, lines: list[str], fontsize: float = 14) -> fitz.Page:
    page = doc.new_page(width=595, height=842)
    page.insert_font(fontname="hei", fontfile=str(paths.SIMHEI))
    y = 80
    for line in lines:
        page.insert_text((72, y), line, fontname="hei", fontsize=fontsize)
        y += fontsize * 1.8
    return page


def _save(doc: fitz.Document, name: str) -> None:
    doc.subset_fonts()
    doc.save(paths.GENERATED / name, garbage=3, deflate=True)


def gen_nonembedded() -> None:
    (paths.GENERATED / "nonembedded-stsong-ucs2.pdf").write_bytes(
        nonembedded_cjk_pdf(GOV_LINES, "STSong-Light", "UniGB-UCS2-H"))
    (paths.GENERATED / "nonembedded-fangsong-gbk.pdf").write_bytes(
        nonembedded_cjk_pdf(GOV_LINES, "FangSong_GB2312", "GBK-EUC-H"))


def gen_markers_base() -> bytes:
    doc = fitz.open()
    page = _cjk_page(doc, ["待加密的测试文件：标题、作者、批注、书签和正文里都放了标记。"])
    page.insert_text((72, 200), MARKERS["body"], fontname="helv", fontsize=14)
    page.add_text_annot((72, 260), MARKERS["note"]).update()
    doc.set_metadata({"title": MARKERS["title"], "author": MARKERS["author"]})
    doc.set_toc([[1, MARKERS["bookmark"], 1]])
    doc.xref_set_key(doc.pdf_catalog(), "Lang", f"({MARKERS['catalog']})")
    doc.subset_fonts()
    data = doc.tobytes(garbage=3, deflate=True)
    (paths.GENERATED / "leak-markers.pdf").write_bytes(data)
    return data


def gen_encrypted(base: bytes) -> None:
    variants = [
        ("encrypted-aes256.pdf", USER_PASSWORD, "AES-256"),
        ("encrypted-aes128.pdf", USER_PASSWORD, "AES-128"),
        ("encrypted-rc4.pdf", USER_PASSWORD, "RC4-128"),
        ("encrypted-owner-only.pdf", "", "AES-256"),
    ]
    for name, user_pw, algorithm in variants:
        writer = PdfWriter(clone_from=io.BytesIO(base))
        writer.encrypt(user_password=user_pw, owner_password=OWNER_PASSWORD, algorithm=algorithm)
        with open(paths.GENERATED / name, "wb") as f:
            writer.write(f)


def gen_annotated() -> None:
    doc = fitz.open()
    lines = ["这一行会被高亮。", "这一行会加下划线。", "这一行会加删除线。", "右边有一条便签批注。"]
    page = _cjk_page(doc, lines)
    y = 80
    for line, add in zip(lines, (page.add_highlight_annot, page.add_underline_annot, page.add_strikeout_annot)):
        add(fitz.Rect(72, y - 14, 72 + 14 * len(line), y + 4))
        y += 14 * 1.8
    page.add_text_annot((480, 140), "便签：请核对第三行的数字。")
    page.add_freetext_annot(fitz.Rect(72, 300, 400, 340), "FreeText annotation", fontsize=12)
    _save(doc, "annotated.pdf")


def gen_form() -> None:
    doc = fitz.open()
    page = _cjk_page(doc, ["申请表", "姓名：", "同意条款：", "所属部门："])
    specs = [
        ("applicant", fitz.PDF_WIDGET_TYPE_TEXT, fitz.Rect(140, 92, 400, 110), "Zhang San"),
        ("agree", fitz.PDF_WIDGET_TYPE_CHECKBOX, fitz.Rect(160, 117, 175, 132), True),
        ("dept", fitz.PDF_WIDGET_TYPE_COMBOBOX, fitz.Rect(160, 142, 300, 160), "Finance"),
    ]
    for name, field_type, rect, value in specs:
        widget = fitz.Widget()
        widget.field_type = field_type
        widget.field_name = name
        widget.rect = rect
        if field_type == fitz.PDF_WIDGET_TYPE_COMBOBOX:
            widget.choice_values = ["R&D", "Finance"]
        widget.field_value = value
        page.add_widget(widget)
    _save(doc, "form.pdf")


def photo_like_jpeg(seed: int, size: tuple[int, int] = (2480, 1650)) -> bytes:
    """程序画的「照片感」大图：渐变 + 色块 + 噪声。不用真实照片，免得样本带版权问题。"""
    rng = np.random.default_rng(seed)
    w, h = size
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    base = np.stack([
        127 + 100 * np.sin(x / rng.uniform(150, 400) + rng.uniform(0, 6)),
        127 + 100 * np.sin(y / rng.uniform(150, 400) + rng.uniform(0, 6)),
        127 + 100 * np.sin((x + y) / rng.uniform(200, 500)),
    ], axis=-1)
    img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    for _ in range(40):
        cx, cy, r = int(rng.integers(0, w)), int(rng.integers(0, h)), int(rng.integers(30, 300))
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=tuple(int(v) for v in rng.integers(0, 255, 3)))
    img = img.filter(ImageFilter.GaussianBlur(2))
    arr = np.asarray(img, dtype=np.float32) + rng.normal(0, 6, (h, w, 3))
    buf = io.BytesIO()
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(buf, "JPEG", quality=95)
    return buf.getvalue()


def gen_image_heavy(count: int = 6) -> None:
    for i in range(count):
        doc = fitz.open()
        for p in range(4):
            page = _cjk_page(doc, [f"图文稿 {i + 1} 第 {p + 1} 页：下方是一张大图。"])
            page.insert_image(fitz.Rect(36, 120, 559, 470), stream=photo_like_jpeg(seed=i * 10 + p))
        _save(doc, f"image-heavy-{i + 1:02d}.pdf")


def _noise_jpeg(seed: int, sigma: float) -> bytes:
    arr = 128 + np.random.default_rng(seed).normal(0, sigma, (1754, 1240))
    buf = io.BytesIO()
    Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).save(buf, "JPEG", quality=80)
    return buf.getvalue()


def gen_big() -> None:
    # 每页一张不同的噪声图，凑够 ≥200 MB：先挑一个让单页大小达标的噪声强度。
    per_page = math.ceil(BIG_MIN_BYTES / BIG_PAGES)
    sigma = next((s for s in (10, 20, 30, 45, 60, 80) if len(_noise_jpeg(0, s)) >= per_page), 80)
    doc = fitz.open()
    for i in range(BIG_PAGES):
        page = doc.new_page(width=595, height=842)
        page.insert_image(fitz.Rect(36, 60, 559, 800), stream=_noise_jpeg(i, sigma))
        page.insert_text((36, 40), f"Page {i + 1} / {BIG_PAGES}", fontname="helv", fontsize=14)
    path = paths.GENERATED / "big-520p.pdf"
    doc.save(path)
    size = path.stat().st_size
    if size < BIG_MIN_BYTES:
        raise RuntimeError(f"big-520p.pdf 只有 {size:,} 字节，不到 200 MB：在 gen_big 的 sigma 候选里加更大的值再跑")


def gen_scans() -> None:
    corpus = [line for line in (paths.REPO / "tools" / "samples" / "scan_corpus.txt")
              .read_text(encoding="utf-8").splitlines() if line.strip()]
    doc = fitz.open()
    for n in range(1, SCAN_PAGES + 1):
        lines = lines_for_page(corpus, n)
        font = paths.NOTO_SANS_SC if n % 2 else paths.SIMSUN   # 一半黑体一半宋体
        jpeg = degrade(render_page(lines, font), seed=n)
        (paths.SCANS / f"scan-{n:02d}.jpg").write_bytes(jpeg)
        (paths.SCANS / f"scan-{n:02d}.txt").write_text("\n".join(lines), encoding="utf-8", newline="")
        page = doc.new_page(width=595, height=842)
        page.insert_image(page.rect, stream=jpeg)
    doc.save(paths.SCANS / "scanned-doc.pdf")


def main() -> None:
    paths.ensure_dirs()
    gen_nonembedded()
    gen_encrypted(gen_markers_base())
    gen_annotated()
    gen_form()
    gen_image_heavy()
    gen_scans()
    gen_big()
    for f in sorted(paths.GENERATED.glob("*.pdf")) + sorted(paths.SCANS.glob("*.pdf")):
        print(f"{f.relative_to(paths.ROOT).as_posix()}  {f.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
