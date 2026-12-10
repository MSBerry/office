"""S0 #5 独立复核：用 openpyxl（data_only=False 与 data_only=True）核对 Univer 算完回写的公式串与缓存值。"""
from __future__ import annotations

import json
import math
import os
import pathlib
import sys

import openpyxl

SAMPLES = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples")) / "sheets"
OUT_DIR = SAMPLES / "_s0_out"


def values_match(actual, expected) -> bool:
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return math.isclose(float(actual), float(expected), rel_tol=1e-6, abs_tol=1e-6)
    return str(actual) == str(expected)


def main() -> int:
    expected_doc = json.loads((SAMPLES / "generated" / "formulas-suite.expected.json").read_text(encoding="utf-8"))
    target = OUT_DIR / "s0_formulas_roundtrip.xlsx"
    if not target.exists():
        print(f"未找到 {target}", file=sys.stderr)
        return 1

    wb_f = openpyxl.load_workbook(target, data_only=False)
    wb_v = openpyxl.load_workbook(target, data_only=True)
    ws_f = wb_f[expected_doc["sheet"]]
    ws_v = wb_v[expected_doc["sheet"]]

    passed = 0
    total = len(expected_doc["cases"])
    print("=== S0 #5: openpyxl 公式串 + 缓存值双重核对 ===")
    for case in expected_doc["cases"]:
        row = case["row"]
        got_formula = ws_f.cell(row, 2).value
        got_val = ws_v.cell(row, 2).value
        f_ok = isinstance(got_formula, str) and got_formula.startswith("=")
        v_ok = values_match(got_val, case["expected"])
        ok = f_ok and v_ok
        if ok:
            passed += 1
        print(
            f"  [{'PASS' if ok else 'FAIL'}] {case['label']:<22s} formula={str(got_formula):<46s} "
            f"cached={got_val!r} expected={case['expected']!r}"
        )
    print(f"S0 #5 汇总：{passed}/{total} 通过")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
