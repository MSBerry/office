"""用本机 WPS（COM 自动化）导出中文 PDF：最接近国内用户手里的真实文件。

WPS 的 COM 接口跟 Office 同名：KWPS（文字）/ KET（表格）/ KWPP（演示）.Application。
2026-12-07 本机 WPS 12.1.0.29690 实测下面用到的调用都可用。
"""
import pathlib

import win32com.client

import paths
from gen_generated import photo_like_jpeg

WD_EXPORT_PDF = 17       # wdExportFormatPDF
XL_TYPE_PDF = 0          # xlTypePDF
PP_SAVE_AS_PDF = 32      # ppSaveAsPDF
PP_LAYOUT_BLANK = 12     # ppLayoutBlank

SLIDES = [
    ("开卷办公 第一期汇报", "PDF 工具：阅读、页面整理、标注签名、转换压缩、加密与 OCR"),
    ("里程碑", "M0 技术验证\rM1 外壳与阅读\rM2 页面整理与保存"),
    ("风险", "引擎年轻、中文字体回退、OCR 准确率"),
]


def contract_paragraphs() -> list[str]:
    paras = ["技术服务合同", "合同编号：KJ-2026-0042"]
    topics = ["服务内容", "服务期限", "费用及支付", "验收标准", "保密义务", "知识产权", "违约责任", "争议解决"]
    for i, topic in enumerate(topics, start=1):
        paras.append(f"第{i}条 {topic}")
        for j in range(1, 5):
            paras.append(f"{i}.{j} 双方就{topic}约定如下：乙方应按照甲方书面要求履行相应义务，"
                         f"如需变更，须经双方协商一致并以书面形式确认，变更内容作为本合同附件，与本合同具有同等效力。")
    paras += ["甲方（盖章）：                乙方（盖章）：", "签订日期：2026年12月7日"]
    return paras


def export_writer(paragraphs: list[str], out: pathlib.Path, table: list[list[str]] | None = None,
                  pictures: tuple[pathlib.Path, ...] = ()) -> None:
    # ⚠️ 别换成 Dispatch：Dispatch 可能挂到用户正开着的 WPS 上，下面的 Quit 会把用户的文档一起关掉；
    # DispatchEx 保证另起一个实例。
    app = win32com.client.DispatchEx("KWPS.Application")
    app.Visible = False
    app.DisplayAlerts = 0  # wdAlertsNone：出错 finally 走 Quit(0) 时不弹「是否保存」卡死
    try:
        doc = app.Documents.Add()
        doc.Range().Text = "\r".join(paragraphs)
        doc.Range().Font.Name = "宋体"
        doc.Range().Font.Size = 12
        title = doc.Paragraphs.Item(1).Range
        title.Font.Name = "黑体"
        title.Font.Size = 18
        if table:
            end = doc.Content.End
            t = doc.Tables.Add(doc.Range(end - 1, end - 1), len(table), len(table[0]))
            for r, row in enumerate(table, start=1):
                for c, value in enumerate(row, start=1):
                    t.Cell(r, c).Range.Text = value
            t.Borders.Enable = 1
        for pic in pictures:
            end = doc.Content.End
            doc.InlineShapes.AddPicture(str(pic), False, True, doc.Range(end - 1, end - 1))
        doc.ExportAsFixedFormat(str(out), WD_EXPORT_PDF)
        doc.Close(0)
    finally:
        app.Quit(0)  # wdDoNotSaveChanges：导出中途出错时文档是脏的，Quit() 会卡在存盘提示上


def export_sheet(out: pathlib.Path) -> None:
    app = win32com.client.DispatchEx("KET.Application")
    app.Visible = False
    app.DisplayAlerts = False  # 出错 finally 走 Quit() 时不弹「是否保存」卡死
    try:
        wb = app.Workbooks.Add()
        ws = wb.Worksheets.Item(1)
        for c, head in enumerate(["项目", "数量", "单价", "金额"], start=1):
            ws.Cells(1, c).Value = head
        for r in range(2, 42):
            ws.Cells(r, 1).Value = f"服务项目{r - 1:02d}"
            ws.Cells(r, 2).Value = r % 7 + 1
            ws.Cells(r, 3).Value = 100 + r * 12.5
            ws.Cells(r, 4).Formula = f"=B{r}*C{r}"
        ws.Cells(42, 1).Value = "合计"
        ws.Cells(42, 4).Formula = "=SUM(D2:D41)"
        wb.ExportAsFixedFormat(XL_TYPE_PDF, str(out))
        wb.Close(False)
    finally:
        app.Quit()


def export_slides(out: pathlib.Path) -> None:
    app = win32com.client.DispatchEx("KWPP.Application")
    app.DisplayAlerts = 1  # ppAlertsNone：出错 finally 走 Quit() 时不弹「是否保存」卡死
    try:
        pres = app.Presentations.Add(False)
        for i, (title, body) in enumerate(SLIDES, start=1):
            slide = pres.Slides.Add(i, PP_LAYOUT_BLANK)
            slide.Shapes.AddTextbox(1, 40, 30, 640, 60).TextFrame.TextRange.Text = title
            slide.Shapes.AddTextbox(1, 40, 110, 640, 300).TextFrame.TextRange.Text = body
        pres.SaveAs(str(out), PP_SAVE_AS_PDF)
        pres.Close()
    finally:
        # ⚠️ 别直接 app.Quit()：关掉唯一一份演示文稿后 wpp.exe 自己退了进程（12.1.0.29690 实测），
        # 这个动态 dispatch 代理再找 Quit 这个属性会报 AttributeError，不是真的调用失败。
        try:
            app.Quit()
        except AttributeError:
            pass


def main() -> None:
    paths.ensure_dirs()
    export_writer(contract_paragraphs(), paths.WPS / "contract.pdf")
    table = [["项目", "数量", "金额（元）"]] + [[f"服务项目{i}", str(i), f"{i * 1234.5:,.2f}"] for i in range(1, 9)]
    export_writer(["季度报告", "一、总体情况", "本季度各项指标完成情况见下表。"], paths.WPS / "report-table.pdf", table=table)
    pics = []
    for i in range(3):
        pic = paths.GENERATED / f"wps-pic-{i + 1}.jpg"
        pic.write_bytes(photo_like_jpeg(seed=100 + i))
        pics.append(pic)
    export_writer(["图文稿", "下面三张是程序生成的大图。"], paths.WPS / "pictures.pdf", pictures=tuple(pics))
    export_sheet(paths.WPS / "sheet.pdf")
    export_slides(paths.WPS / "slides.pdf")
    for f in sorted(paths.WPS.glob("*.pdf")):
        print(f"{f.relative_to(paths.ROOT).as_posix()}  {f.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
