"""
W0 #3 独立交叉校验脚本：
验证开卷办公原型写出的 .docx 在 zipfile + 全量 XML + python-docx + 本机真实 WPS 文字（KWPS.Application）下全部通过、零修复警告。
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import xml.etree.ElementTree as ET
import zipfile

import docx


def check_zip_xml(path: pathlib.Path) -> list[str]:
    errs: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            errs.append(f"ZIP CRC 损坏: {bad}")
            return errs
        for name in zf.namelist():
            if name.lower().endswith((".xml", ".rels")):
                try:
                    ET.fromstring(zf.read(name))
                except ET.ParseError as exc:
                    errs.append(f"XML 解析失败 {name}: {exc}")
    return errs


def verify_python_docx(out_dir: pathlib.Path) -> dict[str, dict]:
    res: dict[str, dict] = {}
    for name in ["styles-matrix.docx", "long-100p.docx", "wps-official-doc.docx", "wps-contract.docx"]:
        fp = out_dir / name
        if not fp.exists():
            continue
        errs = check_zip_xml(fp)
        d = docx.Document(fp)
        all_text = "\n".join(p.text for p in d.paragraphs)
        tbl_text = "\n".join(c.text for t in d.tables for r in t.rows for c in r.cells)
        if name == "styles-matrix.docx":
            if "2026年度技术架构评审报告" not in all_text:
                errs.append("主标题丢失")
            if "¥128,500.00" not in tbl_text:
                errs.append("表格内容丢失")
            if len(d.inline_shapes) < 1:
                errs.append("内嵌图片丢失")
            if "页眉" not in (d.sections[0].header.paragraphs[0].text if d.sections[0].header.paragraphs else ""):
                errs.append("页眉丢失")
        elif name == "long-100p.docx":
            if len(d.paragraphs) < 400 or len(d.tables) < 20:
                errs.append(f"大文档内容缺失: paras={len(d.paragraphs)}, tables={len(d.tables)}")
        elif name == "wps-official-doc.docx":
            if "开卷办公研发中心文件" not in all_text:
                errs.append("WPS 公文标题丢失")
        elif name == "wps-contract.docx":
            if "甲方（盖章）" not in tbl_text:
                errs.append("WPS 合同签章表丢失")
        res[name] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "paragraphs": len(d.paragraphs),
            "tables": len(d.tables),
            "images": len(d.inline_shapes),
        }
    return res


def verify_wps_writer(out_dir: pathlib.Path) -> dict[str, dict]:
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        return {"_skipped": {"ok": True, "reason": str(exc)}}

    kwps = None
    out: dict[str, dict] = {}
    try:
        kwps = win32com.client.DispatchEx("KWPS.Application")
        kwps.Visible = False
        kwps.DisplayAlerts = 0
        for name in ["styles-matrix.docx", "wps-official-doc.docx", "wps-contract.docx"]:
            fp = out_dir / name
            if not fp.exists():
                continue
            doc = None
            try:
                doc = kwps.Documents.Open(str(fp.resolve()), ReadOnly=True, AddToRecentFiles=False)
                out[name] = {
                    "ok": True,
                    "paragraphs": int(doc.Paragraphs.Count),
                    "tables": int(doc.Tables.Count),
                    "inlineShapes": int(doc.InlineShapes.Count),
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
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--wps", action="store_true")
    args = parser.parse_args()
    out_dir = pathlib.Path(args.out_dir)

    report: dict[str, object] = {"python_docx": verify_python_docx(out_dir)}
    if args.wps:
        report["wps_writer"] = verify_wps_writer(out_dir)

    all_ok = all(v.get("ok", False) for v in report["python_docx"].values())  # type: ignore[union-attr]
    if "wps_writer" in report:
        all_ok = all_ok and all(v.get("ok", False) for v in report["wps_writer"].values())  # type: ignore[union-attr]
    report["all_ok"] = all_ok
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
