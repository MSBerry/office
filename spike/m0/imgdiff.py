"""两张渲染图的差异度量：整页比例（diff_ratio，粗筛/趋势用）+ 孤立墨块（isolated_ink_blob，判页面是否缺字缺图用）。

diff_ratio 的问题是分母是整页像素数：一个 12pt 字缺一笔只占几十个像素，淹没在几十万像素的分母里，
比例远低于任何能用的筛查阈值。isolated_ink_blob 不看比例，只看「这块墨迹两边都有，还是只有一边有」，
缺字缺图会留下一块孤立墨块，抗锯齿不会。
"""
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

_NEIGHBORHOOD = ndimage.generate_binary_structure(2, 2)


def _gray(img: Image.Image, size: tuple[int, int] | None = None) -> np.ndarray:
    if img.mode in ("RGBA", "LA", "P"):
        rgba = img.convert("RGBA")
        img = Image.alpha_composite(Image.new("RGBA", rgba.size, (255, 255, 255, 255)), rgba)
    gray = img.convert("L")
    if size and gray.size != size:
        gray = gray.resize(size, Image.Resampling.BILINEAR)
    return np.asarray(gray.filter(ImageFilter.GaussianBlur(1.0)), dtype=np.int16)


def diff_ratio(a: Image.Image, b: Image.Image, threshold: int = 64) -> float:
    ga = _gray(a)
    gb = _gray(b, size=a.size)
    return float((np.abs(ga - gb) > threshold).mean())


def _rgb_on_white(img: Image.Image, size: tuple[int, int] | None = None) -> np.ndarray:
    rgba = img.convert("RGBA")
    flat = Image.alpha_composite(Image.new("RGBA", rgba.size, (255, 255, 255, 255)), rgba).convert("RGB")
    if size and flat.size != size:
        flat = flat.resize(size, Image.Resampling.BILINEAR)
    return np.asarray(flat)


# 合到白底后取 min(R,G,B)，不转灰度：灰度把纯黄高亮（255,255,0）加权成 226，比阈值 64 还亮，
# 整块高亮在灰度下「看不见」；min(R,G,B) 直接取三通道最小值算成 0，和缺字的黑色文字一样「有墨」。
STRONG = 128   # min(R,G,B) 的「有墨」硬阈值：128 落在纯黑文字（~0）和白底（255）正中间，离两边都远
HYST = 48      # 滞后带：护住「两边都画了、灰度不同」的实色色块，不是护细线——一块纯色填充
               # （如浅绿 120,200,130）两引擎抗锯齿/色彩管理算出来的灰度能差 10+，没有局部对比可言，
               # 不加这条带会被判成「单边有墨」（wps/pictures.pdf 第 1 页曾因此出现 486px 假阳性）
LOCAL = 24     # 局部对比阈值：配合 BG_WIN 判断「比周围暗」，不是和白色比
BG_WIN = 9     # 局部背景窗口：护的是细线——MuPDF 把 1px 细线画成浅灰（约 185），按绝对阈值 STRONG+HYST
               # （176）判不出「有墨」，线就会被判成单边缺失（arxiv-attention.pdf 第 8 页曾因此出现
               # 156px 假阳性）；跟 9x9 窗口内的局部背景比，浅灰线相对周围白底仍然「更暗」，能抓住

# 2026-12-07 实测：90 对干净页噪声 ≤1 px；62 条合成缺陷里 53 条在此阈值被抓到。
# 最小命中：gov-catalog-2004 第 6 页页眉「第4页」整个数字 4（8.25pt）8 px，正好压线；
# IRS 表单 7pt j 9 px。已知漏检：IRS 表单 6pt l 3 px（1.5 倍下 6pt 笔画只有 1–2 px 宽，
# 抗锯齿后多数像素浅于 STRONG，算得上实墨的只剩 3 px）。
FLAG_BLOB = 8


def _ink_planes(img: Image.Image, size: tuple[int, int] | None = None) -> tuple[np.ndarray, np.ndarray]:
    v = _rgb_on_white(img, size).min(axis=2).astype(np.int16)
    bg = ndimage.maximum_filter(v, size=BG_WIN)
    strong = v < STRONG
    visible = (v < STRONG + HYST) | ((bg - v) > LOCAL)
    return strong, visible


def _largest_blob(mask: np.ndarray) -> int:
    if not mask.any():
        return 0
    # 膨胀 2 px 再连通：同一处缺陷留下的孤立墨块常常被抗锯齿切成好几小块，不并起来会各算各的，小于阈值被漏判
    grown = ndimage.binary_dilation(mask, structure=np.ones((3, 3), bool), iterations=2)
    lab, n = ndimage.label(grown, structure=np.ones((3, 3), bool))
    return int(np.bincount(lab[mask], minlength=n + 1)[1:].max())


def _orphan_mask(a: Image.Image, b: Image.Image, r: int = 1) -> np.ndarray:
    """孤立墨块的原始布尔掩码，不做矩形抠除——isolated_ink_blob 和 linkBlob 共用这一步，
    前者抠掉 exclude_rects 再找最大连通块，后者反过来只看矩形框里面有多大的连通块。"""
    sa, va = _ink_planes(a)
    sb, vb = _ink_planes(b, size=a.size)
    near_a = ndimage.binary_dilation(va, structure=_NEIGHBORHOOD, iterations=r)
    near_b = ndimage.binary_dilation(vb, structure=_NEIGHBORHOOD, iterations=r)
    return (sa & ~near_b) | (sb & ~near_a)


def _blob_mask(orphan: np.ndarray, rects: tuple) -> np.ndarray:
    """从共享的原始孤立墨块掩码里抠掉 rects，得到 isolated_ink_blob 的同口径掩码（不重算 _ink_planes）。

    独立出来是给 compare_render.py 的截图复用：它和 isolated_ink_blob 要的是同一块掩码，
    拆开之后两边都从这一份 orphan 切，不会走出两条可能悄悄分叉的抠矩形逻辑。
    """
    mask = orphan.copy()
    for x0, y0, x1, y1 in rects:
        mask[max(y0, 0):y1, max(x0, 0):x1] = False
    return mask


def _link_mask(orphan: np.ndarray, rects: tuple) -> np.ndarray:
    """从共享的原始孤立墨块掩码里只留 rects 内部，得到 linked_ink_blob 的同口径掩码。"""
    if not rects:
        return np.zeros_like(orphan)
    inside = np.zeros_like(orphan)
    for x0, y0, x1, y1 in rects:
        inside[max(y0, 0):y1, max(x0, 0):x1] = True
    return orphan & inside


def isolated_ink_blob(a: Image.Image, b: Image.Image, exclude_rects: tuple = (), r: int = 1) -> int:
    """a、b 其中一边有「明显的墨」、另一边连 r px 范围内都看不出痕迹的最大连通块，单位像素。

    exclude_rects 传 (x0,y0,x1,y1) 的像素坐标元组，命中的区域直接从结果里抠掉——
    调用方用它排除 PDF Link 注释矩形（EmbedPDF 画 /Border 方框，MuPDF 不画，那是两个引擎对
    规范的不同取舍，不是「谁漏画了内容」，报告里单独算 linkBlob，不能在这个分数里静默吞掉）。
    """
    orphan = _orphan_mask(a, b, r)
    return _largest_blob(_blob_mask(orphan, exclude_rects))


def linked_ink_blob(a: Image.Image, b: Image.Image, rects: tuple, r: int = 1) -> int:
    """跟 isolated_ink_blob 互补：只看 rects 矩形框内部的最大孤立墨块，单位像素。

    调用方拿它给 PDF Link 注释矩形单独算分——EmbedPDF 画 /Border 方框、MuPDF 不画，这块差异
    不该被 isolated_ink_blob 抠掉之后就当不存在，要单独报出来（见 compare_render.py 的 linkBlob）。
    """
    if not rects:
        return 0
    orphan = _orphan_mask(a, b, r)
    return _largest_blob(_link_mask(orphan, rects))
