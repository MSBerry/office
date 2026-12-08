"""合成扫描件：把已知文字排成 A4 页面图，再做扫描退化（倾斜、模糊、噪声、JPEG 压缩）。

标准答案就是排进去的文字，所以 OCR 字错误率能自动算。
⚠️ 合成件比真实扫描件干净，算出来的准确率偏乐观，报告里要写明。
"""
import io
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

A4_300DPI = (2480, 3508)


def render_page(lines: list[str], font_path, font_px: int = 44, margin: int = 220,
                line_height: float = 1.7) -> Image.Image:
    img = Image.new("L", A4_300DPI, 255)
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(str(font_path), font_px)
    y = margin
    for line in lines:
        draw.text((margin, y), line, font=font, fill=0)
        y += int(font_px * line_height)
    return img


def degrade(img: Image.Image, seed: int, max_skew_deg: float = 1.5, blur_radius: float = 0.9,
            noise_sigma: float = 14.0, jpeg_quality: int = 50) -> bytes:
    rng = random.Random(seed)
    out = img.rotate(rng.uniform(-max_skew_deg, max_skew_deg),
                     resample=Image.Resampling.BICUBIC, fillcolor=255)
    out = out.filter(ImageFilter.GaussianBlur(blur_radius))
    arr = np.asarray(out, dtype=np.float32)
    arr = arr + np.random.default_rng(seed).normal(0.0, noise_sigma, arr.shape)
    out = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
    buf = io.BytesIO()
    out.save(buf, "JPEG", quality=jpeg_quality)
    return buf.getvalue()


def lines_for_page(corpus: list[str], page_no: int, per_page: int = 28) -> list[str]:
    return random.Random(page_no).sample(corpus, k=min(per_page, len(corpus)))
