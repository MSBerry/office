"""第 2 项参照：同一文件、同样的页，用 MuPDF 原生渲染计时。只作参照，不作过关标准。"""
import json
import os
import pathlib
import time

import fitz

SAMPLES = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples"))
OUT = pathlib.Path(os.environ.get("KAIJUAN_M0_OUT", r"F:\tmp\kaijuan-m0-out")) / "bigfile"
JUMPS = [100, 260, 400, 519]
MATRIX = fitz.Matrix(1.5, 1.5)

t0 = time.perf_counter()
doc = fitz.open(SAMPLES / "generated" / "big-520p.pdf")
doc[0].get_pixmap(matrix=MATRIX)
first_ms = round((time.perf_counter() - t0) * 1000)
jumps = []
for idx in JUMPS:
    t = time.perf_counter()
    doc[idx].get_pixmap(matrix=MATRIX)
    jumps.append({"page": idx + 1, "ms": round((time.perf_counter() - t) * 1000)})
result = {"pageCount": doc.page_count, "openAndFirstRenderMs": first_ms, "jumps": jumps}
OUT.mkdir(parents=True, exist_ok=True)
(OUT / "mupdf.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
print(json.dumps(result))
