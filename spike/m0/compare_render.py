"""第 1 项：MuPDF 参考渲染 + 逐页孤立墨块筛查，输出对照页 report.html。

ratio（diff_ratio）只作为趋势参考留着，不再决定过关：它的分母是整页像素数，缺一个字只占几十像素，
比例远低于任何能用的筛查线（见 isolated_ink_blob 的头部说明）。真正决定「这页要不要人看」的是 blob。
"""
import html
import json
import os
import pathlib

import fitz
from PIL import Image

from imgdiff import FLAG_BLOB, _largest_blob, _orphan_mask, diff_ratio

OUT = pathlib.Path(os.environ.get("KAIJUAN_M0_OUT", r"F:\tmp\kaijuan-m0-out")) / "render"
SAMPLES = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples"))

# 这两份样本故意不嵌入字体，缺字形会触发系统回退字形，渲染差异是预期的——算第 9 项的事，不算这里
FALLBACK_FONT_SAMPLES = {"generated/nonembedded-stsong-ucs2.pdf", "generated/nonembedded-fangsong-gbk.pdf"}

CROPS = OUT / "crops"


def _link_rects(doc: "fitz.Document", page_index: int, scale: float, pad: int = 2) -> tuple:
    rects = []
    for ln in doc[page_index].get_links():
        r = ln["from"] * scale
        rects.append((int(r.x0) - pad, int(r.y0) - pad, int(r.x1) + pad + 1, int(r.y1) + pad + 1))
    return tuple(rects)


def _blob_mask(orphan, rects: tuple):
    """从共享的原始孤立墨块掩码里抠掉 rects，得到 isolated_ink_blob 同口径的掩码（给截图用，不重算 _ink_planes）。"""
    mask = orphan.copy()
    for x0, y0, x1, y1 in rects:
        mask[max(y0, 0):y1, max(x0, 0):x1] = False
    return mask


def _link_mask(orphan, rects: tuple):
    """从共享的原始孤立墨块掩码里只留 rects 内部，得到 linked_ink_blob 同口径的掩码（给截图用）。"""
    import numpy as np

    if not rects:
        return np.zeros_like(orphan)
    inside = np.zeros_like(orphan)
    for x0, y0, x1, y1 in rects:
        inside[max(y0, 0):y1, max(x0, 0):x1] = True
    return orphan & inside


def _save_crops(png_a: pathlib.Path, png_b: pathlib.Path, name: str, orphan, k: int = 3, pad: int = 20) -> list[dict]:
    """给最大的 k 个孤立墨块各存一张「EmbedPDF | MuPDF」3x 并排放大图，report.html 直接引用。"""
    import numpy as np
    from scipy import ndimage

    if not orphan.any():
        return []
    k3 = np.ones((3, 3), bool)
    grown = ndimage.binary_dilation(orphan, structure=k3, iterations=2)
    lab, n = ndimage.label(grown, structure=k3)
    counts = np.bincount(lab[orphan], minlength=n + 1)
    wa = Image.open(png_a).convert("RGBA")
    wa = Image.alpha_composite(Image.new("RGBA", wa.size, (255, 255, 255, 255)), wa).convert("RGB")
    wb = Image.open(png_b).convert("RGB")
    if wb.size != wa.size:
        wb = wb.resize(wa.size, Image.Resampling.BILINEAR)
    out = []
    order = np.argsort(counts)[::-1]
    rank = 0
    for idx in order:
        if idx == 0 or counts[idx] == 0 or rank >= k:
            continue
        ys, xs = (lab == idx).nonzero()
        box = (max(int(xs.min()) - pad, 0), max(int(ys.min()) - pad, 0),
               min(int(xs.max()) + pad, wa.size[0]), min(int(ys.max()) + pad, wa.size[1]))
        ca, cb = wa.crop(box), wb.crop(box)
        w, h = ca.size
        canvas = Image.new("RGB", (w * 2 + 4, h), (255, 0, 0))
        canvas.paste(ca, (0, 0))
        canvas.paste(cb, (w + 4, 0))
        zoom = max(1, min(3, 1400 // max(canvas.size)))
        canvas = canvas.resize((canvas.size[0] * zoom, canvas.size[1] * zoom), Image.Resampling.NEAREST)
        fn = f"{name}_v{rank}.png"
        canvas.save(CROPS / fn)
        out.append({"px": int(counts[idx]), "file": (CROPS / fn).relative_to(OUT).as_posix()})
        rank += 1
    return out


def main() -> None:
    CROPS.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))
    scale = manifest["scale"]
    rows = []
    for item in manifest["items"]:
        doc = fitz.open(SAMPLES / item["sample"])
        d = pathlib.Path(item["dir"])
        fallback = item["sample"] in FALLBACK_FONT_SAMPLES
        for i in range(item["pages"]):
            stem = f"p{i + 1:03d}"
            pix = doc[i].get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            pix.save(d / f"{stem}.mupdf.png")
            img_a = Image.open(d / f"{stem}.embedpdf.png")
            img_b = Image.open(d / f"{stem}.mupdf.png")
            rects = _link_rects(doc, i, scale)
            ratio = diff_ratio(img_a, img_b)
            # 每页只算一次原始孤立墨块掩码，blob / link_blob / 两类截图都从它切，不重复跑 _ink_planes
            orphan = _orphan_mask(img_a, img_b)
            blob_mask = _blob_mask(orphan, rects)
            link_mask = _link_mask(orphan, rects)
            blob = _largest_blob(blob_mask)
            link_blob = _largest_blob(link_mask)
            crop_name = f"{item['sample'].replace('/', '__')}_{stem}"
            crops = (_save_crops(d / f"{stem}.embedpdf.png", d / f"{stem}.mupdf.png", crop_name, blob_mask)
                     if blob >= FLAG_BLOB else [])
            link_crops = (_save_crops(d / f"{stem}.embedpdf.png", d / f"{stem}.mupdf.png", f"{crop_name}_link", link_mask)
                          if link_blob >= FLAG_BLOB else [])
            rows.append({
                "sample": item["sample"], "page": i + 1,
                "ratio": round(ratio, 5), "blob": blob, "linkBlob": link_blob, "fallbackFont": fallback,
                "embedpdf": (d / f"{stem}.embedpdf.png").relative_to(OUT).as_posix(),
                "mupdf": (d / f"{stem}.mupdf.png").relative_to(OUT).as_posix(),
                "crops": crops, "linkCrops": link_crops,
            })
        doc.close()

    rows.sort(key=lambda r: r["blob"], reverse=True)
    flagged = [r for r in rows if r["blob"] >= FLAG_BLOB and not r["fallbackFont"]]
    link_rows = [r for r in rows if r["linkBlob"] >= FLAG_BLOB]
    clean_nonfallback = [r for r in rows if not r["fallbackFont"]]
    max_clean_blob = max((r["blob"] for r in clean_nonfallback), default=0)

    parts = ["<meta charset='utf-8'><title>M0 第 1 项 渲染对照</title>",
             f"<h1>共 {len(rows)} 页，{len(flagged)} 页孤立墨块 ≥ {FLAG_BLOB}px（不含字形回退样本）</h1>",
             "<p>blob 是孤立墨块像素数——两边渲染对比，一边有墨另一边连 1px 内都看不出痕迹的最大连通块；"
             "这是判断缺字缺图的真实依据。ratio 是整页差异比例，只作趋势参考，不再决定过关。"
             f"按 blob 从大到小列出全部页，blob ≥ {FLAG_BLOB}px 的页给差异最大的 3 处截图"
             "（左 EmbedPDF，右 MuPDF，3x 放大），其余页直接放整页对照图。</p>"]
    for r in rows:
        tag = " [字形回退样本，算第9项]" if r["fallbackFont"] else ""
        parts.append(f"<h3>{html.escape(r['sample'])} 第 {r['page']} 页{tag}　"
                      f"blob={r['blob']} linkBlob={r['linkBlob']} ratio={r['ratio']}</h3>")
        if r["crops"]:
            for c in r["crops"]:
                parts.append(f"<div>{c['px']}px <img src='{c['file']}'></div>")
        else:
            parts.append(f"<img src='{r['embedpdf']}' width='32%'> <img src='{r['mupdf']}' width='32%'>")

    parts.append(f"<h2>EmbedPDF 画了链接边框（linkBlob &gt;= {FLAG_BLOB}，共 {len(link_rows)} 页）</h2>"
                 "<p>PDFium 把 Link 注释的 /Border 方框画出来，MuPDF 不画——这是两个引擎对规范的不同取舍，"
                 f"不是内容缺失，单独列出不计入上面的 blob 筛查。blob ≥ {FLAG_BLOB}px 的页给差异最大的 3 处截图。</p>")
    for r in link_rows:
        parts.append(f"<div>{html.escape(r['sample'])} 第 {r['page']} 页 linkBlob={r['linkBlob']}</div>")
        for c in r["linkCrops"]:
            parts.append(f"<div>{c['px']}px <img src='{c['file']}'></div>")

    (OUT / "report.html").write_text("\n".join(parts), encoding="utf-8")
    (OUT / "result.json").write_text(json.dumps({"pages": len(rows), "flagged": len(flagged), "rows": rows},
                                                ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"pages": len(rows), "flagged": len(flagged), "linkPages": len(link_rows),
                      "maxCleanBlob": max_clean_blob, "worst": rows[:5]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
