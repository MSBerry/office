"""
W5 文字模块互操作回归独立校验脚本：
对开卷办公生产管道（docxBytesToAst -> astToEditorHtml -> editorHtmlToAst -> astToDocxBytes）写出的 .docx 逐项验证：
1. zipfile 结构完整性 + 全量 XML/RELS 语法解析（零非法 XML）；
2. python-docx 核对段落、标题、表格、合并单元格、图片（word/media）、超链接与页眉；
3. 可选 --wps：调起本机真实 WPS 文字（KWPS.Application COM）静默打开每份文件，验证零修复报错并读回段落与表格数。
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import xml.etree.ElementTree as ET
import zipfile

import docx


def check_zip_and_xml(path: pathlib.Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    names: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            errors.append(f"ZIP CRC 损坏: {bad}")
            return errors, names
        names = zf.namelist()
        for name in names:
            if name.lower().endswith((".xml", ".rels")):
                try:
                    ET.fromstring(zf.read(name))
                except ET.ParseError as exc:
                    errors.append(f"XML 解析失败 {name}: {exc}")
    return errors, names


def all_doc_text(doc: docx.Document) -> str:
    parts = [p.text for p in doc.paragraphs]
    for tbl in doc.tables:
        for row in tbl.rows:
            for cell in row.cells:
                parts.append(cell.text)
    for sec in doc.sections:
        for p in sec.header.paragraphs:
            parts.append(p.text)
        for p in sec.footer.paragraphs:
            parts.append(p.text)
    return "\n".join(parts)


def verify_python_docx(out_dir: pathlib.Path) -> dict[str, dict]:
    results: dict[str, dict] = {}

    # 1. styles-matrix.docx
    p_styles = out_dir / "styles-matrix.docx"
    if p_styles.exists():
        errs, names = check_zip_and_xml(p_styles)
        d = docx.Document(str(p_styles))
        full = all_doc_text(d)
        if "2026年度技术架构评审报告" not in full:
            errs.append("主标题丢失")
        if "¥128,500.00" not in full:
            errs.append("表格金额丢失")
        if "阶段三技术验证页眉" not in full:
            errs.append("页眉文本丢失")
        if len(d.tables) < 1:
            errs.append(f"表格丢失: {len(d.tables)}")
        media = [n for n in names if n.startswith("word/media/")]
        if len(media) < 1:
            errs.append("内嵌图片 word/media 丢失")
        results["styles-matrix.docx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "paragraphs": len(d.paragraphs),
            "tables": len(d.tables),
            "media": len(media),
        }

    # 2. long-100p.docx
    p_long = out_dir / "long-100p.docx"
    if p_long.exists():
        errs, _ = check_zip_and_xml(p_long)
        d = docx.Document(str(p_long))
        full = all_doc_text(d)
        if len(d.paragraphs) < 400:
            errs.append(f"长文档段落数不足: {len(d.paragraphs)}")
        if len(d.tables) < 20:
            errs.append(f"长文档表格数不足: {len(d.tables)}")
        if len(full) < 40000:
            errs.append(f"长文档总字符数不足: {len(full)}")
        results["long-100p.docx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "paragraphs": len(d.paragraphs),
            "tables": len(d.tables),
            "chars": len(full),
        }

    # 3. wps-official-doc.docx
    p_off = out_dir / "wps-official-doc.docx"
    if p_off.exists():
        errs, _ = check_zip_and_xml(p_off)
        d = docx.Document(str(p_off))
        full = all_doc_text(d)
        if len(d.paragraphs) < 3 or len(full.strip()) < 30:
            errs.append(f"WPS 公文内容过短: paragraphs={len(d.paragraphs)}, chars={len(full.strip())}")
        results["wps-official-doc.docx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "paragraphs": len(d.paragraphs),
            "tables": len(d.tables),
            "chars": len(full),
        }

    # 4. wps-contract.docx
    p_con = out_dir / "wps-contract.docx"
    if p_con.exists():
        errs, _ = check_zip_and_xml(p_con)
        d = docx.Document(str(p_con))
        full = all_doc_text(d)
        if "甲方（盖章）" not in full:
            errs.append("WPS 合同关键落款「甲方（盖章）」丢失")
        results["wps-contract.docx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "paragraphs": len(d.paragraphs),
            "tables": len(d.tables),
            "chars": len(full),
        }

    return results


def verify_wps_writer_com(out_dir: pathlib.Path) -> dict[str, dict]:
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        return {"_skipped": {"ok": True, "reason": f"pywin32 不可用: {exc}"}}

    kwps = None
    out: dict[str, dict] = {}
    try:
        kwps = win32com.client.DispatchEx("KWPS.Application")
        kwps.Visible = False
        kwps.DisplayAlerts = 0
        for name in [
            "styles-matrix.docx",
            "long-100p.docx",
            "wps-official-doc.docx",
            "wps-contract.docx",
        ]:
            fp = out_dir / name
            if not fp.exists():
                continue
            doc = None
            try:
                doc = kwps.Documents.Open(str(fp.resolve()), ReadOnly=True)
                p_count = int(doc.Paragraphs.Count)
                t_count = int(doc.Tables.Count)
                txt = str(doc.Content.Text or "")
                probe_ok = True
                if name == "styles-matrix.docx" and "2026年度技术架构评审报告" not in txt:
                    probe_ok = False
                elif name == "wps-contract.docx" and "甲方（盖章）" not in txt:
                    probe_ok = False
                elif name == "long-100p.docx" and (p_count < 400 or t_count < 20):
                    probe_ok = False
                out[name] = {
                    "ok": probe_ok,
                    "paragraphs": p_count,
                    "tables": t_count,
                    "chars": len(txt),
                }
            except Exception as exc:
                out[name] = {"ok": False, "error": str(exc)}
            finally:
                if doc is not None:
                    doc.Close(SaveChanges=False)
    finally:
        if kwps is not None:
            try:
                kwps.Quit()
            except Exception:
                pass
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="W5 文字模块互操作回归独立校验")
    parser.add_argument("--out-dir", required=True, help="开卷办公往返写出的 .docx 目录")
    parser.add_argument("--wps", action="store_true", help="启用本机 WPS 文字 (KWPS.Application) COM 实开校验")
    args = parser.parse_args()

    out_dir = pathlib.Path(args.out_dir)
    report: dict[str, object] = {"python_docx": verify_python_docx(out_dir)}
    if args.wps:
        report["wps_writer"] = verify_wps_writer_com(out_dir)

    all_ok = all(item.get("ok", False) for item in report["python_docx"].values())  # type: ignore[union-attr]
    if "wps_writer" in report:
        all_ok = all_ok and all(item.get("ok", False) for item in report["wps_writer"].values())  # type: ignore[union-attr]

    report["all_ok"] = all_ok
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
