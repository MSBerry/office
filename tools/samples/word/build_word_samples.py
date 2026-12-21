"""
第三期文字文档（Word / .docx）样本语料生成脚本（输出到 KAIJUAN_SAMPLES/word/，不进仓库）。
生成四类样本：
  1. generated/ : python-docx 构造的样式矩阵（标题/字号/颜色/缩进/列表/合并表/图片/超链接/页眉页脚）与 100 页 5 万字大文档
  2. wps/       : 本机真实 WPS 文字（KWPS.Application COM）导出的中文公文、合同与加密 .docx
  3. edge/      : 损坏、加密、修订(Track Changes)、批注、OMML 公式、SmartArt、文本框、宏(.docm) 负例/保护探测样本
  4. text/      : GB18030 / UTF-8 BOM 中文 .txt（含生僻字 镕、喆、堃）与 GFM .md
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import pathlib
import struct
import sys
import zipfile
import zlib

import docx
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_COLOR_INDEX
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor

ROOT = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", "F:/tmp/kaijuan-samples")) / "word"
GEN_DIR = ROOT / "generated"
WPS_DIR = ROOT / "wps"
EDGE_DIR = ROOT / "edge"
TEXT_DIR = ROOT / "text"


def make_sample_png_bytes(width: int = 160, height: int = 80) -> bytes:
    """无外部图片依赖生成一张蓝绿渐变 PNG，用于内嵌图片往返验证。"""
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw = bytearray()
    for y in range(height):
        raw.append(0)
        for x in range(width):
            r = 31
            g = int(90 + (120 * x) / max(1, width - 1))
            b = int(180 - (60 * y) / max(1, height - 1))
            raw.extend((r, g, b))
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        + chunk(b"IEND", b"")
    )


def add_hyperlink(paragraph, url: str, text: str) -> None:
    part = paragraph.part
    r_id = part.relate_to(url, docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    hl = OxmlElement("w:hyperlink")
    hl.set(qn("r:id"), r_id)
    new_run = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "0563C1")
    u = OxmlElement("w:u")
    u.set(qn("w:val"), "single")
    rPr.append(color)
    rPr.append(u)
    new_run.append(rPr)
    t = OxmlElement("w:t")
    t.text = text
    new_run.append(t)
    hl.append(new_run)
    paragraph._p.append(hl)


def set_cell_shading(cell, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    tcPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>'))


def set_run_chinese_font(run, font_name: str) -> None:
    run.font.name = font_name
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:eastAsia"), font_name)


def build_styles_matrix() -> pathlib.Path:
    doc = docx.Document()
    sec = doc.sections[0]
    sec.page_width = Cm(21.0)
    sec.page_height = Cm(29.7)
    sec.top_margin = Cm(2.54)
    sec.bottom_margin = Cm(2.54)
    sec.left_margin = Cm(3.18)
    sec.right_margin = Cm(3.18)

    sec.header.paragraphs[0].text = "开卷办公 · 阶段三技术验证页眉"
    sec.footer.paragraphs[0].text = "内部测试文档 · 2026"

    h1 = doc.add_heading("2026年度技术架构评审报告", level=1)
    h1.alignment = WD_ALIGN_PARAGRAPH.CENTER

    p_intro = doc.add_paragraph()
    p_intro.paragraph_format.first_line_indent = Pt(24)
    p_intro.paragraph_format.line_spacing = 1.5
    p_intro.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    r1 = p_intro.add_run("本报告用于验证中文公文与办公文档的")
    set_run_chinese_font(r1, "宋体")
    r1.font.size = Pt(12)  # 小四

    r2 = p_intro.add_run("加粗重点、")
    set_run_chinese_font(r2, "微软雅黑")
    r2.bold = True
    r2.font.size = Pt(12)
    r2.font.color.rgb = RGBColor(0xC0, 0x00, 0x00)

    r3 = p_intro.add_run("斜体下划线、")
    set_run_chinese_font(r3, "微软雅黑")
    r3.italic = True
    r3.underline = True
    r3.font.size = Pt(12)

    r4 = p_intro.add_run("删除线高亮")
    set_run_chinese_font(r4, "黑体")
    r4.font.strike = True
    r4.font.highlight_color = WD_COLOR_INDEX.YELLOW
    r4.font.size = Pt(12)

    r5 = p_intro.add_run("以及首行缩进与 1.5 倍行距排版还原度。")
    set_run_chinese_font(r5, "宋体")
    r5.font.size = Pt(12)

    doc.add_heading("一、核心能力清单", level=2)
    for item in ["离线本地运行，文档绝不上传云端", "宽松开源许可证（MIT / Apache-2.0）", "与 PDF / 表格同窗混开与一键导出矢量 PDF"]:
        bp = doc.add_paragraph(item, style="List Bullet")
        bp.paragraph_format.space_after = Pt(4)

    doc.add_heading("二、实施步骤", level=2)
    for step in ["W0 八项硬指标技术验证", "W1–W4 渐进式模块交付", "W5 真机 WPS 文字互操作回归"]:
        doc.add_paragraph(step, style="List Number")

    doc.add_heading("三、预算与明细表（含合并表头）", level=2)
    table = doc.add_table(rows=4, cols=4)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    # 合并首行 0..3
    merged = table.cell(0, 0).merge(table.cell(0, 3))
    merged.text = "2026 研发资源汇总表"
    set_cell_shading(merged, "1F4E79")
    for run in merged.paragraphs[0].runs:
        run.bold = True
        run.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    merged.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    headers = ["编号", "模块名称", "负责团队", "预算（元）"]
    for c, text in enumerate(headers):
        cell = table.cell(1, c)
        cell.text = text
        set_cell_shading(cell, "D9E1F2")
        for run in cell.paragraphs[0].runs:
            run.bold = True

    rows_data = [
        ["W-01", "文档引擎与排版", "基础平台研发部", "¥128,500.00"],
        ["W-02", "OOXML 双向转换", "文档内核组", "¥96,000.00"],
    ]
    for r_idx, row_vals in enumerate(rows_data, start=2):
        for c_idx, val in enumerate(row_vals):
            table.cell(r_idx, c_idx).text = val

    p_link = doc.add_paragraph("项目主页：")
    add_hyperlink(p_link, "https://github.com/MSBerry/office", "开卷办公 GitHub 仓库")

    p_img = doc.add_paragraph()
    p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_img.add_run().add_picture(io.BytesIO(make_sample_png_bytes()), width=Cm(6.0))

    out = GEN_DIR / "styles-matrix.docx"
    doc.save(out)
    return out


def build_long_100p() -> pathlib.Path:
    """约 50,000 汉字 + 20 张嵌入表的长文档，用于 W0 #4 性能压测。"""
    doc = docx.Document()
    doc.add_heading("开卷办公长文档性能压测样本（5万字 + 20张表）", level=1)
    base_para = (
        "开卷办公是一款面向 Windows 桌面用户的本地离线开源办公套件，坚持宽松许可证、零遥测与原子保存机制。"
        "本段文本用于模拟真实长篇合同、招投标文件与行业研究报告的中文段落排版、分页计算与 OOXML 序列化开销，"
        "确保在五万汉字与数十张业务表格并存的条件下仍能保持两秒内解析与流畅编辑体验。"
    )  # 130+ 汉字
    for sec_idx in range(1, 101):
        doc.add_heading(f"第 {sec_idx} 章 业务规范与实施方案", level=2)
        for p_idx in range(4):
            p = doc.add_paragraph(f"（{sec_idx}.{p_idx + 1}）{base_para}")
            p.paragraph_format.first_line_indent = Pt(24)
        if sec_idx % 5 == 0:
            tbl = doc.add_table(rows=5, cols=4)
            tbl.style = "Table Grid"
            for r in range(5):
                for c in range(4):
                    tbl.cell(r, c).text = f"表{sec_idx // 5}-R{r + 1}C{c + 1}"
    out = GEN_DIR / "long-100p.docx"
    doc.save(out)
    return out


def inject_xml_into_docx(src: pathlib.Path, dst: pathlib.Path, replacements: dict[str, bytes], extra_files: dict[str, bytes] | None = None) -> None:
    with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = replacements.get(item.filename, zin.read(item.filename))
            zout.writestr(item, data)
        for k, v in (extra_files or {}).items():
            zout.writestr(k, v)


def build_edge_samples(base_docx: pathlib.Path) -> list[pathlib.Path]:
    outputs: list[pathlib.Path] = []

    # 1. 损坏文件
    corrupt = EDGE_DIR / "corrupt.docx"
    corrupt.write_bytes(b"NOT_A_VALID_DOCX_ZIP_FILE_1234567890")
    outputs.append(corrupt)

    # 2. 加密 OLE2 魔数文件
    enc = EDGE_DIR / "encrypted.docx"
    enc.write_bytes(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 512)
    outputs.append(enc)

    with zipfile.ZipFile(base_docx, "r") as zf:
        orig_doc_xml = zf.read("word/document.xml").decode("utf-8")

    # 3. 含审阅修订（Track Changes: w:ins / w:del）
    tc_xml = orig_doc_xml.replace(
        "</w:body>",
        '<w:p><w:ins w:id="1" w:author="审阅人" w:date="2026-12-21T00:00:00Z"><w:r><w:t>新增修订内容</w:t></w:r></w:ins>'
        '<w:del w:id="2" w:author="审阅人" w:date="2026-12-21T00:00:00Z"><w:r><w:delText>删除旧条款</w:delText></w:r></w:del></w:p></w:body>',
    ).encode("utf-8")
    p_tc = EDGE_DIR / "with-track-changes.docx"
    inject_xml_into_docx(base_docx, p_tc, {"word/document.xml": tc_xml})
    outputs.append(p_tc)

    # 4. 含批注（word/comments.xml）
    p_cmt = EDGE_DIR / "with-comments.docx"
    comments_xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0" w:author="法务"><w:p><w:r><w:t>请核对违约金比例</w:t></w:r></w:p></w:comment></w:comments>'.encode("utf-8")
    inject_xml_into_docx(base_docx, p_cmt, {}, {"word/comments.xml": comments_xml})
    outputs.append(p_cmt)

    # 5. 含 OMML 数学公式（m:oMath）
    math_xml = orig_doc_xml.replace(
        "</w:body>",
        '<w:p><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>E=mc^2</m:t></m:r></m:oMath></w:p></w:body>',
    ).encode("utf-8")
    p_math = EDGE_DIR / "with-omml-math.docx"
    inject_xml_into_docx(base_docx, p_math, {"word/document.xml": math_xml})
    outputs.append(p_math)

    # 6. 含 SmartArt（word/diagrams/data1.xml）
    p_smart = EDGE_DIR / "with-smartart.docx"
    inject_xml_into_docx(base_docx, p_smart, {}, {"word/diagrams/data1.xml": b"<dgm:dataModel xmlns:dgm='http://schemas.openxmlformats.org/drawingml/2006/diagram'/>"})
    outputs.append(p_smart)

    # 7. 含文本框（w:txbxContent）
    tb_xml = orig_doc_xml.replace(
        "</w:body>",
        '<w:p><w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>浮动文本框</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r></w:p></w:body>',
    ).encode("utf-8")
    p_tb = EDGE_DIR / "with-textbox.docx"
    inject_xml_into_docx(base_docx, p_tb, {"word/document.xml": tb_xml})
    outputs.append(p_tb)

    # 8. 含 VBA 宏（.docm）
    p_macro = EDGE_DIR / "with-macro.docm"
    inject_xml_into_docx(base_docx, p_macro, {}, {"word/vbaProject.bin": b"FAKE_VBA_PROJECT_PAYLOAD"})
    outputs.append(p_macro)

    return outputs


def build_text_and_md_samples() -> list[pathlib.Path]:
    outputs: list[pathlib.Path] = []
    notice_text = (
        "关于启用开卷办公套件的通知\r\n"
        "各部门同事（含姓名生僻字测试：镕、喆、堃）：\r\n"
        "即日起全面支持本地离线处理 PDF、电子表格与文字文档。\r\n"
    )
    gbk_path = TEXT_DIR / "gbk-notice.txt"
    gbk_path.write_bytes(notice_text.encode("gb18030"))
    outputs.append(gbk_path)

    utf8_bom_path = TEXT_DIR / "utf8-bom-notice.txt"
    utf8_bom_path.write_bytes(b"\xef\xbb\xbf" + notice_text.encode("utf-8"))
    outputs.append(utf8_bom_path)

    md_text = (
        "# 开卷办公 Markdown 规范样本\n\n"
        "这是一段包含 **加粗**、*斜体*、`行内代码` 与 [项目链接](https://github.com/MSBerry/office) 的中文说明。\n\n"
        "## 功能对照表\n\n"
        "| 模块 | 扩展名 | 许可证 |\n"
        "| --- | --- | --- |\n"
        "| PDF | .pdf | Apache-2.0 |\n"
        "| 表格 | .xlsx / .csv | Apache-2.0 |\n"
        "| 文字 | .docx / .md | MIT / Apache-2.0 |\n\n"
        "```ts\nconst greeting = '你好，开卷办公';\n```\n"
    )
    md_path = TEXT_DIR / "gfm-spec.md"
    md_path.write_text(md_text, encoding="utf-8")
    outputs.append(md_path)
    return outputs


def build_wps_writer_samples() -> list[pathlib.Path]:
    """使用本机真实 WPS 文字（KWPS.Application COM）导出中文公文、合同与加密 .docx。"""
    outputs: list[pathlib.Path] = []
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        print(f"[warn] pywin32 不可用，跳过 WPS 文字样本生成: {exc}")
        return outputs

    kwps = None
    try:
        kwps = win32com.client.DispatchEx("KWPS.Application")
        kwps.Visible = False
        kwps.DisplayAlerts = 0

        # 1. 真 WPS 中文红头公文
        doc1 = kwps.Documents.Add()
        p1 = doc1.Paragraphs.Add()
        p1.Range.Text = "开卷办公研发中心文件\r"
        p1.Range.Font.Name = "黑体"
        p1.Range.Font.Size = 22
        p1.Range.Font.Bold = True
        p1.Range.Font.Color = 0x0000CC  # BGR 红色
        p1.Alignment = 1  # Center

        p2 = doc1.Content.Paragraphs.Add()
        p2.Range.Text = "关于开展第三期文字文档模块技术验证的通知\r"
        p2.Range.Font.Name = "微软雅黑"
        p2.Range.Font.Size = 14
        p2.Range.Font.Bold = True
        p2.Range.Font.Color = 0x000000
        p2.Alignment = 1

        p3 = doc1.Content.Paragraphs.Add()
        p3.Range.Text = "各研发小组：请严格按照 W0 八项硬指标完成真实中文文档往返验证，确保在 WPS 与 Word 中打开零修复弹窗。\r"
        p3.Range.Font.Name = "宋体"
        p3.Range.Font.Size = 12
        p3.Alignment = 0
        p3.FirstLineIndent = 24

        out_official = WPS_DIR / "wps-official-doc.docx"
        doc1.SaveAs2(str(out_official.resolve()), FileFormat=12)  # 12 = wdFormatXMLDocument (.docx)
        doc1.Close(SaveChanges=False)
        outputs.append(out_official)

        # 2. 真 WPS 中文合同（含签章表）
        doc2 = kwps.Documents.Add()
        doc2.Content.Text = "技术服务合作协议\r甲方：开卷科技有限公司\r乙方：星河软件工作室\r本协议经双方盖章生效。\r"
        rng = doc2.Content
        rng.Collapse(0)  # wdCollapseEnd
        tbl = doc2.Tables.Add(rng, 3, 2)
        tbl.Borders.Enable = True
        tbl.Cell(1, 1).Range.Text = "签署方"
        tbl.Cell(1, 2).Range.Text = "代表与日期"
        tbl.Cell(2, 1).Range.Text = "甲方（盖章）"
        tbl.Cell(2, 2).Range.Text = "2026年12月21日"
        tbl.Cell(3, 1).Range.Text = "乙方（盖章）"
        tbl.Cell(3, 2).Range.Text = "2026年12月21日"
        out_contract = WPS_DIR / "wps-contract.docx"
        doc2.SaveAs2(str(out_contract.resolve()), FileFormat=12)
        doc2.Close(SaveChanges=False)
        outputs.append(out_contract)

        # 3. 真 WPS 加密 .docx（最后保存，避免污染前两份文档的密码状态）
        doc3 = kwps.Documents.Add()
        doc3.Content.Text = "这是一份带打开密码保护的 WPS 文字加密文档。\r"
        doc3.Password = "kaijuan-word-pw"
        out_enc = WPS_DIR / "wps-encrypted.docx"
        doc3.SaveAs2(str(out_enc.resolve()), FileFormat=12)
        doc3.Close(SaveChanges=False)
        outputs.append(out_enc)
    except Exception as exc:
        print(f"[warn] WPS 文字 COM 导出失败（不影响 python-docx 样本）: {exc}")
    finally:
        if kwps is not None:
            try:
                kwps.Quit()
            except Exception:
                pass
    return outputs


def sha256_of(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def main() -> int:
    for d in (GEN_DIR, WPS_DIR, EDGE_DIR, TEXT_DIR):
        d.mkdir(parents=True, exist_ok=True)

    styles_path = build_styles_matrix()
    long_path = build_long_100p()
    edge_paths = build_edge_samples(styles_path)
    text_paths = build_text_and_md_samples()
    wps_paths = build_wps_writer_samples()

    all_files = [styles_path, long_path, *edge_paths, *text_paths, *wps_paths]
    index = {
        "root": str(ROOT),
        "count": len(all_files),
        "files": [
            {
                "rel": str(p.relative_to(ROOT)).replace("\\", "/"),
                "bytes": p.stat().st_size,
                "sha256_16": sha256_of(p),
            }
            for p in all_files
        ],
    }
    (ROOT / "INDEX.json").write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(index, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
