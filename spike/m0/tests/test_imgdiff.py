"""差异度量只负责筛出「要人看的页」，所以它要对真差异敏感、对抗锯齿和尺寸差一像素不敏感。"""
from PIL import Image, ImageDraw

from imgdiff import diff_ratio


# 钉住基线：完全相同为零
def test_完全相同为零():
    img = Image.new("L", (200, 200), 255)
    assert diff_ratio(img, img.copy()) == 0.0


# 钉住比例的含义：一成面积涂黑，结果约为 0.1
def test_一成面积涂黑约为一成():
    a = Image.new("L", (200, 200), 255)
    b = a.copy()
    ImageDraw.Draw(b).rectangle((0, 0, 199, 19), fill=0)
    assert 0.09 <= diff_ratio(a, b) <= 0.11


# 钉住：EmbedPDF 的 PNG 带 alpha，直接转灰度会把透明当成黑色，整页都算成差异
def test_透明底按白底算():
    a = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    b = Image.new("L", (100, 100), 255)
    assert diff_ratio(a, b) == 0.0


# 钉住：两个引擎取整方式不同，宽度可能差一像素，不能因此报错或误报
def test_尺寸差一像素也能比():
    assert diff_ratio(Image.new("L", (200, 200), 255), Image.new("L", (201, 200), 255)) == 0.0
