"""手写最小 PDF：正文引用一个不嵌入的中文字体，用来测阅读器缺字体时怎么回退。

国内真实文件里最常见的两种不嵌字体写法：
- Java 系统用 iText 生成的报表 / 发票：STSong-Light + UniGB-UCS2-H
- 老公文：FangSong_GB2312 + GBK-EUC-H
PyMuPDF 写中文一定会嵌字体，造不出这种文件，所以这里手写对象。
"""

ENCODINGS = {
    "UniGB-UCS2-H": "utf-16-be",
    "GBK-EUC-H": "gbk",
}


def nonembedded_cjk_pdf(lines: list[str], font_name: str, cmap: str) -> bytes:
    codec = ENCODINGS[cmap]
    body = ["BT", "/F1 16 Tf", "72 770 Td", "24 TL"]
    for line in lines:
        body.append(f"<{line.encode(codec).hex().upper()}> Tj T*")
    body.append("ET")
    content = "\n".join(body).encode("ascii")
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n" % len(content) + content + b"\nendstream",
        f"<< /Type /Font /Subtype /Type0 /BaseFont /{font_name} /Encoding /{cmap} "
        f"/DescendantFonts [6 0 R] >>".encode("ascii"),
        f"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /{font_name} "
        f"/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> "
        f"/FontDescriptor 7 0 R /DW 1000 >>".encode("ascii"),
        f"<< /Type /FontDescriptor /FontName /{font_name} /Flags 6 "
        f"/FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 "
        f"/CapHeight 700 /StemV 80 >>".encode("ascii"),
    ]
    out = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for num, obj in enumerate(objs, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % num + obj + b"\nendobj\n"
    xref_at = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref_at)
    return bytes(out)
