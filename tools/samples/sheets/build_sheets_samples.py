"""生成第二期表格模块（Sheets）S0 技术验证与集成测试样本语料。

样本放在 KAIJUAN_SAMPLES/sheets/ 下（默认 F:/tmp/kaijuan-samples/sheets/），不进仓库。
包含四类样本：
  - generated/: openpyxl 生成的大表、全样式矩阵、公式套件、条件格式/数据验证
  - wps/: 本机 WPS 表格（KET.Application COM）导出的真实中文财务报表、含图表表、加密表
  - csv/: GB18030（无 BOM）、UTF-8 BOM、UTF-8 无 BOM、TSV
  - edge/: 图表、透视表、宏 (.xlsm)、切片器、加密、损坏文件（用于验证探测准确率）
"""
from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import shutil
import sys
import zipfile

import openpyxl
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.formatting.rule import CellIsRule, ColorScaleRule, DataBarRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

SAMPLES_ROOT = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples")) / "sheets"
GEN_DIR = SAMPLES_ROOT / "generated"
WPS_DIR = SAMPLES_ROOT / "wps"
CSV_DIR = SAMPLES_ROOT / "csv"
EDGE_DIR = SAMPLES_ROOT / "edge"


def ensure_clean_dirs() -> None:
    repo = pathlib.Path(__file__).resolve().parents[3]
    resolved = SAMPLES_ROOT.resolve()
    if len(resolved.parts) < 3 or resolved == repo or repo in resolved.parents:
        raise SystemExit(f"KAIJUAN_SAMPLES 路径不安全：{resolved}")
    if SAMPLES_ROOT.exists():
        shutil.rmtree(SAMPLES_ROOT)
    for d in (GEN_DIR, WPS_DIR, CSV_DIR, EDGE_DIR):
        d.mkdir(parents=True, exist_ok=True)


def build_styles_matrix() -> pathlib.Path:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "样式矩阵"
    ws.sheet_properties.tabColor = "1F7A5A"
    ws.freeze_panes = "B3"

    thin = Side(style="thin", color="888888")
    med = Side(style="medium", color="1F4E79")
    dbl = Side(style="double", color="C00000")

    ws.merge_cells("A1:G1")
    ws["A1"] = "开卷办公 2026 年度季度汇总表（样式与格式矩阵）"
    ws["A1"].font = Font(name="微软雅黑", size=14, bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill("solid", fgColor="1F4E79")
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 30

    headers = ["编号", "部门名称", "日期", "单价（元）", "增长率", "状态", "备注说明（自动换行测试）"]
    for idx, text in enumerate(headers, start=1):
        cell = ws.cell(row=2, column=idx, value=text)
        cell.font = Font(name="宋体", size=11, bold=True, color="1F4E79")
        cell.fill = PatternFill("solid", fgColor="D9E1F2")
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = Border(top=med, bottom=med, left=thin, right=thin)
    ws.row_dimensions[2].height = 24

    rows = [
        ("KJ-001", "基础平台研发部", dt.date(2026, 3, 15), 12580.5, 0.1865, True, "第一行长中文说明文本，用来验证自动换行与行高渲染效果。"),
        ("KJ-002", "商业化增长组", dt.date(2026, 6, 30), 8900.0, -0.042, False, "包含斜体/下划线/删除线等字体样式验证。"),
        ("KJ-003", "财经与法务中心", dt.date(2026, 9, 1), 156420.75, 0.3512, True, "大额千分位人民币格式与右对齐核对。"),
        ("KJ-004", "设计体验实验室", dt.date(2026, 12, 10), 420.0, 0.0, True, "合并单元格前一行数据。"),
    ]
    for i, r in enumerate(rows, start=3):
        ws.cell(i, 1, r[0]).alignment = Alignment(horizontal="center", vertical="center")
        ws.cell(i, 2, r[1]).font = Font(name="微软雅黑", size=10, italic=(i == 4), underline="single" if i == 4 else None)
        c_date = ws.cell(i, 3, r[2])
        c_date.number_format = "yyyy-mm-dd"
        c_date.alignment = Alignment(horizontal="center", vertical="center")

        c_price = ws.cell(i, 4, r[3])
        c_price.number_format = "¥#,##0.00"
        c_price.alignment = Alignment(horizontal="right", vertical="center")

        c_rate = ws.cell(i, 5, r[4])
        c_rate.number_format = "0.00%"
        c_rate.font = Font(name="微软雅黑", size=10, color="C00000" if r[4] < 0 else "008000", strike=(i == 4))
        c_rate.alignment = Alignment(horizontal="right", vertical="center")

        ws.cell(i, 6, r[5]).alignment = Alignment(horizontal="center", vertical="center")
        c_note = ws.cell(i, 7, r[6])
        c_note.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)

        for col in range(1, 8):
            ws.cell(i, col).border = Border(top=thin, bottom=thin, left=thin, right=thin)
        ws.row_dimensions[i].height = 36

    ws.merge_cells("A7:C7")
    ws["A7"] = "合计金额"
    ws["A7"].font = Font(name="黑体", size=11, bold=True)
    ws["A7"].alignment = Alignment(horizontal="right", vertical="center")
    ws["D7"] = "=SUM(D3:D6)"
    ws["D7"].number_format = "¥#,##0.00"
    ws["D7"].font = Font(name="微软雅黑", size=11, bold=True, color="1F4E79")
    ws["D7"].border = Border(top=thin, bottom=dbl, left=thin, right=thin)

    widths = [12, 20, 14, 16, 12, 10, 34]
    for idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w

    ws2 = wb.create_sheet("隐藏参考表")
    ws2.sheet_state = "hidden"
    ws2["A1"] = "税率"
    ws2["B1"] = 0.06

    out = GEN_DIR / "styles-matrix.xlsx"
    wb.save(out)
    return out


def build_formulas_suite() -> tuple[pathlib.Path, pathlib.Path]:
    wb = openpyxl.Workbook()
    ws_detail = wb.active
    ws_detail.title = "明细"
    ws_detail.append(["编号", "部门", "单价", "数量", "金额", "评级"])
    depts = ["研发", "产品", "运营", "研发", "财务", "研发", "产品", "运营", "财务", "研发"]
    rows = []
    for i in range(1, 11):
        code = f"P{i:03d}"
        dept = depts[i - 1]
        price = 100 * i + 25.5
        qty = (i % 4) + 2
        row_idx = i + 1
        ws_detail.append([
            code,
            dept,
            price,
            qty,
            f"=C{row_idx}*D{row_idx}",
            f'=IF(E{row_idx}>2000,"高","常规")',
        ])
        rows.append((code, dept, price, qty, price * qty))

    ws_sum = wb.create_sheet("汇总")
    ws_sum.append(["指标", "公式结果"])
    total = sum(r[4] for r in rows)
    avg = total / len(rows)
    rd_sum = sum(r[4] for r in rows if r[1] == "研发")
    rd_cnt = sum(1 for r in rows if r[1] == "研发")
    p005_amt = next(r[4] for r in rows if r[0] == "P005")
    p008_dept = next(r[1] for r in rows if r[0] == "P008")

    cases = [
        ("总金额", "=SUM('明细'!E2:E11)", total),
        ("平均金额", "=AVERAGE('明细'!E2:E11)", avg),
        ("研发部金额", '=SUMIFS(\'明细\'!E2:E11,\'明细\'!B2:B11,"研发")', rd_sum),
        ("研发部笔数", '=COUNTIFS(\'明细\'!B2:B11,"研发")', rd_cnt),
        ("VLOOKUP查P005金额", '=VLOOKUP("P005",\'明细\'!A2:E11,5,FALSE)', p005_amt),
        ("INDEX_MATCH查P008部门", '=INDEX(\'明细\'!B2:B11,MATCH("P008",\'明细\'!A2:A11,0))', p008_dept),
        ("IFERROR除零保护", '=IFERROR(100/0,"安全兜底")', "安全兜底"),
        ("TEXT格式化", '=TEXT(DATE(2026,12,10),"yyyy-mm-dd")', "2026-12-10"),
        ("字符串拼接与长度", '=LEN("开卷办公")', 4),
    ]
    for label, formula, _ in cases:
        ws_sum.append([label, formula])

    out = GEN_DIR / "formulas-suite.xlsx"
    wb.save(out)

    expected = {
        "sheet": "汇总",
        "cases": [
            {"row": idx + 2, "label": label, "formula": formula, "expected": val}
            for idx, (label, formula, val) in enumerate(cases)
        ],
    }
    exp_path = GEN_DIR / "formulas-suite.expected.json"
    exp_path.write_text(json.dumps(expected, ensure_ascii=False, indent=2), encoding="utf-8")
    return out, exp_path


def build_big_100k() -> pathlib.Path:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "十万数据"
    headers = [f"列{c:02d}" for c in range(1, 21)]
    ws.append(headers)

    # 5,000 rows × 20 columns = 100,000 cells; 4 formula columns = 20,000 formulas
    for r in range(2, 5002):
        row = [
            f"ID-{r - 1:05d}",
            (r % 50) + 1,
            round(12.5 + (r % 100) * 1.35, 2),
            (r % 20) + 10,
            (r % 30) + 5,
            (r % 40) + 8,
            (r % 25) + 3,
            (r % 15) + 1,
            f"=B{r}*C{r}",
            f"=SUM(D{r}:H{r})",
            f"=AVERAGE(D{r}:H{r})",
            f'=IF(I{r}>1000,"大单","普通")',
            f"华东区-城市{(r % 12) + 1}",
            f"产品线{(r % 6) + 1}",
            r * 0.5,
            (r % 7) * 100,
            (r % 9) * 50,
            "有效" if r % 5 != 0 else "待审",
            f"批次-{(r // 100) + 1}",
            f"备注{r}",
        ]
        ws.append(row)

    ws_sum = wb.create_sheet("大表汇总")
    ws_sum["A1"] = "总金额"
    ws_sum["B1"] = "=SUM('十万数据'!I2:I5001)"
    ws_sum["A2"] = "总件数"
    ws_sum["B2"] = "=SUM('十万数据'!J2:J5001)"

    out = GEN_DIR / "big-100k-formulas.xlsx"
    wb.save(out)
    return out


def build_advanced_features() -> pathlib.Path:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "高级特性"
    ws.append(["员工", "部门", "得分", "链接", "备注"])
    depts = ["研发部", "产品部", "运营部", "财务部"]
    for i in range(1, 26):
        r = i + 1
        ws.append([f"员工{i:02d}", depts[i % 4], 55 + (i * 7) % 45, "开卷办公官网", f"说明{i}"])
        ws.cell(r, 4).hyperlink = "https://github.com/MSBerry/office"
    ws["A2"].comment = Comment("重点关注员工表现", "主管")
    ws.auto_filter.ref = "A1:E26"

    ws.conditional_formatting.add(
        "C2:C26",
        CellIsRule(operator="greaterThanOrEqual", formula=["85"], fill=PatternFill("solid", fgColor="C6EFCE")),
    )
    ws.conditional_formatting.add(
        "C2:C26",
        ColorScaleRule(start_type="min", start_color="F8696B", end_type="max", end_color="63BE7B"),
    )
    ws.conditional_formatting.add(
        "C2:C26",
        DataBarRule(start_type="min", end_type="max", color="5B9BD5"),
    )

    dv_dept = DataValidation(type="list", formula1='"研发部,产品部,运营部,财务部"', allow_blank=True)
    ws.add_data_validation(dv_dept)
    dv_dept.add("B2:B26")

    dv_score = DataValidation(type="whole", operator="between", formula1="0", formula2="100")
    ws.add_data_validation(dv_score)
    dv_score.add("C2:C26")

    out = GEN_DIR / "advanced-features.xlsx"
    wb.save(out)
    return out


def build_edge_samples() -> None:
    # 1. Chart
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "图表页"
    ws.append(["季度", "销售额"])
    for q, val in [("Q1", 120), ("Q2", 185), ("Q3", 210), ("Q4", 260)]:
        ws.append([q, val])
    chart = BarChart()
    chart.title = "季度销售额"
    chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=5), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=5))
    ws.add_chart(chart, "D2")
    wb.save(EDGE_DIR / "with-chart.xlsx")

    # Helper: clone a minimal xlsx and inject OOXML part for detection test
    base_xlsx = EDGE_DIR / "_base_tmp.xlsx"
    wb0 = openpyxl.Workbook()
    wb0.active["A1"] = "探测测试"
    wb0.save(base_xlsx)

    def inject_part(target: pathlib.Path, member: str, payload: bytes) -> None:
        with zipfile.ZipFile(base_xlsx, "r") as zin, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                zout.writestr(item, zin.read(item.filename))
            zout.writestr(member, payload)

    # 2. PivotTable
    inject_part(
        EDGE_DIR / "with-pivot.xlsx",
        "xl/pivotTables/pivotTable1.xml",
        b'<?xml version="1.0" encoding="UTF-8"?><pivotTableDefinition name="PT1"/>',
    )
    # 3. VBA Macro (.xlsm)
    inject_part(
        EDGE_DIR / "with-macro.xlsm",
        "xl/vbaProject.bin",
        b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1FAKEVBA",
    )
    # 4. Slicer
    inject_part(
        EDGE_DIR / "with-slicer.xlsx",
        "xl/slicers/slicer1.xml",
        b'<?xml version="1.0" encoding="UTF-8"?><slicers/>',
    )
    base_xlsx.unlink()

    # 5. Encrypted (OLE2 Compound File magic + EncryptedPackage marker)
    (EDGE_DIR / "encrypted.xlsx").write_bytes(
        b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64 + "EncryptedPackage".encode("utf-16-le") + b"\x00" * 64
    )

    # 6. Corrupt
    (EDGE_DIR / "corrupt.xlsx").write_bytes(b"THIS IS NOT A VALID XLSX OR ZIP FILE 1234567890")


def build_csv_samples() -> None:
    lines = [
        '编号,客户名称,金额,备注',
        '1,"北京开卷科技有限公司, 总部",12800.50,"第一季度""重点""客户"',
        '2,"上海星辰软件",9500.00,"多行备注测试\n第二行中文内容"',
        '3,"深圳云帆智能",43210.75,"包含生僻字：镕、喆、堃"',
    ]
    text = "\r\n".join(lines) + "\r\n"
    (CSV_DIR / "gbk-sales.csv").write_bytes(text.encode("gb18030"))
    (CSV_DIR / "utf8-bom-sales.csv").write_bytes(b"\xef\xbb\xbf" + text.encode("utf-8"))
    (CSV_DIR / "utf8-nobom-sales.csv").write_bytes(text.encode("utf-8"))
    tsv = "编号\t部门\t人数\t预算\r\n1\t研发部\t42\t1200000\r\n2\t产品部\t18\t480000\r\n"
    (CSV_DIR / "tab-separated.tsv").write_bytes(tsv.encode("utf-8"))


def build_wps_samples() -> list[str]:
    produced: list[str] = []
    try:
        import win32com.client  # type: ignore
    except Exception as exc:
        print(f"跳过 WPS 样本（pywin32 不可用）：{exc}")
        return produced

    app = win32com.client.DispatchEx("KET.Application")
    app.Visible = False
    app.DisplayAlerts = False
    try:
        # 1. Real WPS Chinese financial workbook
        wb = app.Workbooks.Add()
        ws = wb.Worksheets.Item(1)
        ws.Name = "财务明细"
        ws.Range("A1:E1").Merge()
        ws.Cells(1, 1).Value = "2026年第四季度部门费用报销明细"
        ws.Cells(1, 1).Font.Name = "微软雅黑"
        ws.Cells(1, 1).Font.Size = 14
        ws.Cells(1, 1).Font.Bold = True
        headers = ["日期", "部门", "费用类别", "数量", "金额"]
        for c, h in enumerate(headers, start=1):
            cell = ws.Cells(2, c)
            cell.Value = h
            cell.Font.Bold = True
            cell.Interior.Color = 0xF2E1D9  # BGR
        depts = ["研发部", "产品部", "运营部", "财务部"]
        cats = ["云服务费", "差旅费", "办公采购", "测试设备"]
        for r in range(3, 23):
            ws.Cells(r, 1).Value = f"2026-12-{(r - 2):02d}"
            ws.Cells(r, 2).Value = depts[r % 4]
            ws.Cells(r, 3).Value = cats[(r * 3) % 4]
            ws.Cells(r, 4).Value = (r % 5) + 1
            ws.Cells(r, 5).Value = 250.5 * (r - 2)
            ws.Cells(r, 5).NumberFormat = "¥#,##0.00"
        ws.Cells(23, 1).Value = "合计"
        ws.Cells(23, 5).Formula = "=SUM(E3:E22)"
        ws.Cells(23, 5).NumberFormat = "¥#,##0.00"
        ws.Columns("A:E").AutoFit()

        ws2 = wb.Worksheets.Add(After=ws)
        ws2.Name = "部门汇总"
        ws2.Cells(1, 1).Value = "部门"
        ws2.Cells(1, 2).Value = "报销总额"
        for idx, d in enumerate(depts, start=2):
            ws2.Cells(idx, 1).Value = d
            ws2.Cells(idx, 2).Formula = f'=SUMIFS(\'财务明细\'!E3:E22,\'财务明细\'!B3:B22,"{d}")'
            ws2.Cells(idx, 2).NumberFormat = "¥#,##0.00"
        ws2.Columns("A:B").AutoFit()

        out_fin = WPS_DIR / "wps-finance.xlsx"
        wb.SaveAs(str(out_fin), 51)  # xlOpenXMLWorkbook
        produced.append(out_fin.name)

        # 2. Real WPS workbook with chart (unencrypted; save BEFORE setting password)
        chart_obj = ws2.ChartObjects().Add(180, 10, 320, 200)
        chart_obj.Chart.SetSourceData(ws2.Range("A1:B5"))
        out_chart = WPS_DIR / "wps-chart.xlsx"
        wb.SaveAs(str(out_chart), 51)
        produced.append(out_chart.name)

        # 3. Real WPS password-encrypted workbook
        out_enc = WPS_DIR / "wps-encrypted.xlsx"
        wb.SaveAs(str(out_enc), 51, "kaijuan123")
        produced.append(out_enc.name)

        wb.Close(False)
    finally:
        app.Quit()
    return produced


def main() -> int:
    ensure_clean_dirs()
    build_styles_matrix()
    build_formulas_suite()
    build_big_100k()
    build_advanced_features()
    build_edge_samples()
    build_csv_samples()
    wps_files = build_wps_samples()

    all_files = sorted(
        p.relative_to(SAMPLES_ROOT).as_posix()
        for p in SAMPLES_ROOT.rglob("*")
        if p.is_file() and p.name != "INDEX.json"
    )
    index = [
        {"path": rel, "bytes": (SAMPLES_ROOT / rel).stat().st_size}
        for rel in all_files
    ]
    (SAMPLES_ROOT / "INDEX.json").write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已生成 {len(index)} 份表格样本（含 WPS 导出 {len(wps_files)} 份）到 {SAMPLES_ROOT}")
    for entry in index:
        print(f"  {entry['path']:40s} {entry['bytes']:>10,d} B")
    return 0


if __name__ == "__main__":
    sys.exit(main())
