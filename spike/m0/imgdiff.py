"""两张渲染图的差异度量：合到白底、转灰度、轻微模糊（抵消两个引擎抗锯齿的差别），再数明显不同的像素占比。"""
import numpy as np
from PIL import Image, ImageFilter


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
