"""第 1 项：MuPDF 参考渲染 + 逐页差异筛查，输出对照页 report.html。

FLAG_AT 只决定「哪些页要人看」，不是过关标准；过关看人工对照（设计 §10 第 1 项）。
"""
import html
import json
import os
import pathlib

import fitz
from PIL import Image

from imgdiff import diff_ratio

OUT = pathlib.Path(os.environ.get("KAIJUAN_M0_OUT", r"F:\tmp\kaijuan-m0-out")) / "render"
SAMPLES = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples"))
FLAG_AT = 0.005   # 超过 0.5% 的像素明显不同，就列进人工对照


def main() -> None:
    manifest = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    scale = manifest["scale"]
    rows = []
    for item in manifest["items"]:
        doc = fitz.open(SAMPLES / item["sample"])
        d = pathlib.Path(item["dir"])
        for i in range(item["pages"]):
            stem = f"p{i + 1:03d}"
            pix = doc[i].get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            pix.save(d / f"{stem}.mupdf.png")
            ratio = diff_ratio(Image.open(d / f"{stem}.embedpdf.png"), Image.open(d / f"{stem}.mupdf.png"))
            rows.append({"sample": item["sample"], "page": i + 1, "ratio": round(ratio, 5),
                         "embedpdf": (d / f"{stem}.embedpdf.png").relative_to(OUT).as_posix(),
                         "mupdf": (d / f"{stem}.mupdf.png").relative_to(OUT).as_posix()})
    rows.sort(key=lambda r: r["ratio"], reverse=True)
    flagged = [r for r in rows if r["ratio"] > FLAG_AT]
    parts = ["<meta charset='utf-8'><title>M0 第 1 项 渲染对照</title>",
             f"<h1>共 {len(rows)} 页，{len(flagged)} 页超过筛查阈值 {FLAG_AT}</h1>",
             "<p>左 EmbedPDF，右 MuPDF。逐页看：缺字、缺图、错位才算问题；抗锯齿和字形细节差异不算。"
             "拿不准的页，用 Edge 打开原文件对照。</p>"]
    for r in flagged:
        parts.append(f"<h3>{html.escape(r['sample'])} 第 {r['page']} 页 差异 {r['ratio']}</h3>"
                     f"<img src='{r['embedpdf']}' width='48%'> <img src='{r['mupdf']}' width='48%'>")
    (OUT / "report.html").write_text("\n".join(parts), encoding="utf-8")
    (OUT / "result.json").write_text(json.dumps({"pages": len(rows), "flagged": len(flagged), "rows": rows},
                                                ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"pages": len(rows), "flagged": len(flagged), "worst": rows[:5]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
