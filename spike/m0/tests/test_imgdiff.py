"""diff_ratio 只用来看整页差异的大致趋势；判断「这页是不是缺字缺图」靠 isolated_ink_blob——
整页比例的分母是全页像素数，一个 12pt 字缺一笔只占几十像素，比例远低于任何能用的筛查线，
isolated_ink_blob 不看比例，只看「这块墨迹两边都有，还是只有一边有」。"""
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from imgdiff import diff_ratio, isolated_ink_blob

FONT = "node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf"
FLAG_BLOB = 8  # 与 compare_render.py 的 FLAG_BLOB 对齐，判据见那边的实测注释


def _draw_cjk(text: str) -> Image.Image:
    # 12pt 正文在 compare_render.py 的 1.5x 渲染比例下约 18px，这里按任务要求取约 24px（12pt 的 2x）
    img = Image.new("RGB", (320, 50), (255, 255, 255))
    ImageDraw.Draw(img).text((10, 8), text, font=ImageFont.truetype(FONT, 24), fill=(0, 0, 0))
    return img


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


# 钉住 isolated_ink_blob 的核心场景：缺一个汉字留下的孤立墨块要过 FLAG_BLOB
def test_缺一个汉字能过筛查线():
    full = "开卷办公第一期汇报"
    chars = list(full)
    chars[len(chars) // 2] = "　"  # 换成全角空格而不是整体重排，模拟「这个字没画出来」而非「排版变了」
    assert isolated_ink_blob(_draw_cjk(full), _draw_cjk("".join(chars))) >= FLAG_BLOB


# 钉住：min(R,G,B) 而非灰度——纯黄高亮按灰度算是 226（> 64 阈值外，等于「看不见」），
# 按蓝通道算是 0（和黑色文字一样「有墨」），缺一块高亮必须被当作缺内容
def test_纯黄高亮缺失能过筛查线():
    a = Image.new("RGB", (100, 100), (255, 255, 255))
    ImageDraw.Draw(a).rectangle((10, 10, 89, 89), fill=(255, 255, 0))
    b = Image.new("RGB", (100, 100), (255, 255, 255))
    assert isolated_ink_blob(a, b) >= FLAG_BLOB


# 钉住：同一段文字换一点抗锯齿（轻微模糊半径）不能把两个引擎的正常渲染差异误判成缺字
def test_抗锯齿级别的渲染差异不过筛查线():
    text = "开卷办公第一期汇报"
    a = _draw_cjk(text)
    b = _draw_cjk(text).filter(ImageFilter.GaussianBlur(0.5))
    assert isolated_ink_blob(a, b) < FLAG_BLOB
