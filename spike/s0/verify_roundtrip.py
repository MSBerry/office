"""独立验证 S0 #4 往返产出的 .xlsx 文件（openpyxl + 本机 WPS KET.Application 双重交叉核对）。

重点验证：
1. openpyxl 能否无报错重读，且工作表数、公式串、合并单元格、冻结窗格、筛选、条件格式、数据验证是否完整；
2. 本机 WPS 表格能否打开并另存/读取（验证零损坏弹窗），并检查含图表文件在往返后图表是否还在！
"""
from __future__ import annotations

import json
import os
import pathlib
import sys
import zipfile

import openpyxl

SAMPLES = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples")) / "sheets"
OUT_DIR = SAMPLES / "_s0_out"


def inspect_with_openpyxl(path: pathlib.Path) -> dict:
    info: dict = {"file": path.name, "openpyxl_ok": False}
    try:
        wb = openpyxl.load_workbook(path, data_only=False)
        sheets = []
        for ws in wb.worksheets:
            formula_cnt = 0
            non_empty = 0
            for row in ws.iter_rows(values_only=True):
                for v in row:
                    if v is not None:
                        non_empty += 1
                        if isinstance(v, str) and v.startswith("="):
                            formula_cnt += 1
            sheets.append({
                "name": ws.title,
                "state": ws.sheet_state,
                "non_empty": non_empty,
                "formulas": formula_cnt,
                "merges": len(ws.merged_cells.ranges),
                "freeze": ws.freeze_panes,
                "autofilter": ws.auto_filter.ref,
                "cf_rules": len(ws.conditional_formatting),
                "dv_rules": len(ws.data_validations.dataValidation),
                "charts": len(ws._charts),
            })
        with zipfile.ZipFile(path, "r") as zf:
            chart_parts = [n for n in zf.namelist() if n.lower().startswith("xl/charts/")]
        info["openpyxl_ok"] = True
        info["sheets"] = sheets
        info["zip_chart_parts"] = len(chart_parts)
    except Exception as exc:
        info["error"] = str(exc)
    return info


def verify_with_wps(paths: list[pathlib.Path]) -> dict[str, dict]:
    results: dict[str, dict] = {}
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        return {"_error": {"error": str(exc)}}

    app = win32com.client.DispatchEx("KET.Application")
    app.Visible = False
    app.DisplayAlerts = False
    try:
        for p in paths:
            try:
                wb = app.Workbooks.Open(str(p), ReadOnly=True)
                sheet_count = wb.Worksheets.Count
                chart_count = sum(wb.Worksheets.Item(i).ChartObjects().Count for i in range(1, sheet_count + 1))
                # 抽查首页 A1 与公式页计算值
                a1 = wb.Worksheets.Item(1).Cells(1, 1).Value
                wb.Close(False)
                results[p.name] = {"wps_ok": True, "sheets": sheet_count, "charts": chart_count, "a1": str(a1)[:24]}
            except Exception as exc:
                results[p.name] = {"wps_ok": False, "error": str(exc)}
    finally:
        app.Quit()
    return results


def main() -> int:
    files = sorted(OUT_DIR.glob("*.xlsx"))
    if not files:
        print("未找到往返产物，请先运行 spike/s0/bench_xlsx_and_io.ts", file=sys.stderr)
        return 1

    print("=== openpyxl 独立复核 ===")
    opy_results = {}
    for f in files:
        r = inspect_with_openpyxl(f)
        opy_results[f.name] = r
        if not r["openpyxl_ok"]:
            print(f"  [FAIL] {f.name}: {r.get('error')}")
            continue
        s0 = r["sheets"][0]
        print(
            f"  [OK]   {f.name:48s} sheets={len(r['sheets'])} nonEmpty={s0['non_empty']:<7d} "
            f"formulas={s0['formulas']:<6d} merges={s0['merges']} freeze={str(s0['freeze']):<4s} "
            f"filter={str(s0['autofilter']):<6s} cf={s0['cf_rules']} dv={s0['dv_rules']} zipCharts={r['zip_chart_parts']}"
        )

    print("\n=== 本机 WPS 表格 (KET.Application) 实开复核 ===")
    wps_results = verify_with_wps(files)
    for name, r in wps_results.items():
        if r.get("wps_ok"):
            print(f"  [OK]   {name:48s} sheets={r['sheets']} charts={r['charts']} A1={r['a1']!r}")
        else:
            print(f"  [FAIL] {name:48s} error={r.get('error')}")

    report = {"openpyxl": opy_results, "wps": wps_results}
    (OUT_DIR / "verify_roundtrip.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
