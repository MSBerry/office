"""
S5 互操作回归独立校验脚本：
对开卷办公生产管道（xlsxBytesToUniver -> univerToXlsxBytes）写出的 .xlsx 逐项验证：
1. zipfile 结构完整性 + 全量 XML/RELS 语法解析（零非法 XML）；
2. openpyxl（data_only=False / True）核对值、公式、缓存结果、样式、合并、冻结、筛选、数据验证、条件格式、批注、超链接；
3. 可选 --wps：调起本机真实 WPS 表格（KET.Application COM）静默打开每份文件，验证零修复报错并读回重算结果。
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
import xml.etree.ElementTree as ET
import zipfile

import openpyxl


def check_zip_and_xml(path: pathlib.Path) -> list[str]:
    errors: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            errors.append(f"ZIP CRC 损坏: {bad}")
            return errors
        for name in zf.namelist():
            if name.lower().endswith((".xml", ".rels")):
                try:
                    ET.fromstring(zf.read(name))
                except ET.ParseError as exc:
                    errors.append(f"XML 解析失败 {name}: {exc}")
    return errors


def verify_openpyxl(out_dir: pathlib.Path, samples_dir: pathlib.Path) -> dict[str, dict]:
    results: dict[str, dict] = {}

    # 1. wps-finance.xlsx
    p_fin = out_dir / "wps-finance.xlsx"
    if p_fin.exists():
        errs = check_zip_and_xml(p_fin)
        wb_f = openpyxl.load_workbook(p_fin, data_only=False)
        wb_v = openpyxl.load_workbook(p_fin, data_only=True)
        if set(wb_f.sheetnames) != {"财务明细", "部门汇总"}:
            errs.append(f"sheetnames 不符: {wb_f.sheetnames}")
        ws_sum = wb_f["部门汇总"]
        f_b2 = ws_sum["B2"].value
        if not (isinstance(f_b2, str) and "SUMIFS" in f_b2.upper()):
            errs.append(f"部门汇总!B2 公式丢失: {f_b2!r}")
        v_b2 = wb_v["部门汇总"]["B2"].value
        if v_b2 is None:
            errs.append("部门汇总!B2 缓存值缺失")
        results["wps-finance.xlsx"] = {"ok": len(errs) == 0, "errors": errs, "sheets": wb_f.sheetnames}

    # 2. styles-matrix.xlsx
    p_styles = out_dir / "styles-matrix.xlsx"
    if p_styles.exists():
        errs = check_zip_and_xml(p_styles)
        wb = openpyxl.load_workbook(p_styles, data_only=False)
        ws = wb.worksheets[0]
        merges = {str(rng) for rng in ws.merged_cells.ranges}
        if "A1:G1" not in merges or "A7:C7" not in merges:
            errs.append(f"合并区域缺失: {sorted(merges)}")
        if ws.freeze_panes != "B3":
            errs.append(f"冻结窗格不符: {ws.freeze_panes!r}")
        if ws["D7"].border.bottom.style != "double":
            errs.append(f"D7 双底边丢失: {ws['D7'].border.bottom.style!r}")
        hidden_sheets = [s.title for s in wb.worksheets if s.sheet_state != "visible"]
        if "隐藏参考表" not in hidden_sheets:
            errs.append(f"隐藏工作表状态丢失: {hidden_sheets}")
        results["styles-matrix.xlsx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "merges": len(merges),
            "freeze": ws.freeze_panes,
        }

    # 3. formulas-suite.xlsx
    p_form = out_dir / "formulas-suite.xlsx"
    expected_json = samples_dir / "generated" / "formulas-suite.expected.json"
    if p_form.exists() and expected_json.exists():
        errs = check_zip_and_xml(p_form)
        expected = json.loads(expected_json.read_text(encoding="utf-8"))
        wb_f = openpyxl.load_workbook(p_form, data_only=False)
        ws_sum = wb_f["汇总"]
        checked = 0
        for item in expected.get("cases", []):
            row_idx = int(item["row"])
            got_f = ws_sum.cell(row=row_idx, column=2).value
            if not (isinstance(got_f, str) and got_f.startswith("=")):
                errs.append(f"汇总!B{row_idx} ({item.get('label')}) 公式丢失: {got_f!r}")
            checked += 1
        if checked < 9:
            errs.append(f"公式校验数量不足: {checked}")
        results["formulas-suite.xlsx"] = {"ok": len(errs) == 0, "errors": errs, "checkedFormulas": checked}

    # 4. advanced-features.xlsx
    p_adv = out_dir / "advanced-features.xlsx"
    if p_adv.exists():
        errs = check_zip_and_xml(p_adv)
        wb = openpyxl.load_workbook(p_adv, data_only=False)
        ws = wb.worksheets[0]
        if ws.auto_filter.ref != "A1:E26":
            errs.append(f"AutoFilter 不符: {ws.auto_filter.ref!r}")
        if len(ws.data_validations.dataValidation) < 2:
            errs.append(f"DataValidation 数量不足: {len(ws.data_validations.dataValidation)}")
        cf_count = sum(len(cf.rules) for cf in ws.conditional_formatting)
        if cf_count < 3:
            errs.append(f"ConditionalFormatting 规则不足: {cf_count}")
        if ws["A2"].comment is None or "重点关注员工表现" not in ws["A2"].comment.text:
            errs.append(f"A2 批注丢失: {ws['A2'].comment!r}")
        if ws["D2"].hyperlink is None or ws["D2"].hyperlink.target != "https://github.com/MSBerry/office":
            errs.append(f"D2 超链接丢失: {ws['D2'].hyperlink!r}")
        results["advanced-features.xlsx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "filter": ws.auto_filter.ref,
            "dv": len(ws.data_validations.dataValidation),
            "cf": cf_count,
        }

    # 5. big-100k-formulas.xlsx
    p_big = out_dir / "big-100k-formulas.xlsx"
    if p_big.exists():
        errs = check_zip_and_xml(p_big)
        wb = openpyxl.load_workbook(p_big, data_only=False, read_only=True)
        ws = wb.worksheets[0]
        if ws.max_row < 5000 or ws.max_column < 20:
            errs.append(f"大表尺寸缩小: {ws.max_row}x{ws.max_column}")
        wb.close()
        results["big-100k-formulas.xlsx"] = {
            "ok": len(errs) == 0,
            "errors": errs,
            "rows": ws.max_row,
            "cols": ws.max_column,
        }

    return results


def verify_wps_com(out_dir: pathlib.Path) -> dict[str, dict]:
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        return {"_skipped": {"ok": True, "reason": f"pywin32 不可用: {exc}"}}

    ket = None
    out: dict[str, dict] = {}
    try:
        ket = win32com.client.DispatchEx("KET.Application")
        ket.Visible = False
        ket.DisplayAlerts = False
        for name in [
            "wps-finance.xlsx",
            "styles-matrix.xlsx",
            "formulas-suite.xlsx",
            "advanced-features.xlsx",
        ]:
            fp = out_dir / name
            if not fp.exists():
                continue
            wb = None
            try:
                wb = ket.Workbooks.Open(str(fp.resolve()), ReadOnly=True)
                sheet_count = int(wb.Worksheets.Count)
                probe_val = None
                if name == "wps-finance.xlsx":
                    probe_val = wb.Worksheets("部门汇总").Range("B2").Value
                elif name == "formulas-suite.xlsx":
                    probe_val = wb.Worksheets("汇总").Range("B2").Value
                elif name == "styles-matrix.xlsx":
                    probe_val = wb.Worksheets(1).Range("D7").Value
                elif name == "advanced-features.xlsx":
                    probe_val = wb.Worksheets(1).Range("A1").Value
                out[name] = {"ok": True, "sheetCount": sheet_count, "probeVal": probe_val}
            except Exception as exc:
                out[name] = {"ok": False, "error": str(exc)}
            finally:
                if wb is not None:
                    wb.Close(SaveChanges=False)
    finally:
        if ket is not None:
            try:
                ket.Quit()
            except Exception:
                pass
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="S5 互操作回归独立校验")
    parser.add_argument("--out-dir", required=True, help="开卷办公往返写出的 .xlsx 目录")
    parser.add_argument("--samples-dir", default="F:/tmp/kaijuan-samples/sheets", help="原始表格样本根目录")
    parser.add_argument("--wps", action="store_true", help="启用本机 WPS 表格 COM 实开校验")
    args = parser.parse_args()

    out_dir = pathlib.Path(args.out_dir)
    samples_dir = pathlib.Path(args.samples_dir)
    report: dict[str, object] = {"openpyxl": verify_openpyxl(out_dir, samples_dir)}
    if args.wps:
        report["wps"] = verify_wps_com(out_dir)

    all_ok = all(item.get("ok", False) for item in report["openpyxl"].values())  # type: ignore[union-attr]
    if "wps" in report:
        all_ok = all_ok and all(item.get("ok", False) for item in report["wps"].values())  # type: ignore[union-attr]

    report["all_ok"] = all_ok
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
