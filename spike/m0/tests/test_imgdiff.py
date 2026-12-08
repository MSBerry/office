"""diff_ratio 只用来看整页差异的大致趋势；判断「这页是不是缺字缺图」靠 isolated_ink_blob——
整页比例的分母是全页像素数，一个 12pt 字缺一笔只占几十像素，比例远低于任何能用的筛查线，
isolated_ink_blob 不看比例，只看「这块墨迹两边都有，还是只有一边有」。"""
import pathlib

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from imgdiff import FLAG_BLOB, diff_ratio, isolated_ink_blob, linked_ink_blob

# 绝对路径：相对路径只在从仓库根跑 pytest 时成立，cd 到 spike/m0 再跑会找不到文件
FONT = str(pathlib.Path(__file__).resolve().parents[3] / "node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf")


def _draw_cjk(text: str, size: int = 18, dx: int = 0) -> Image.Image:
    # 18px：对应 compare_render.py 的 12pt 正文在 1.5x 渲染比例下的实际大小，不是任意取的倍数
    img = Image.new("RGB", (320, 50), (255, 255, 255))
    ImageDraw.Draw(img).text((10 + dx, 8), text, font=ImageFont.truetype(FONT, size), fill=(0, 0, 0))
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


# 钉住：min(R,G,B) 而非灰度——纯黄高亮（255,255,0）按灰度算是 226（> 64 阈值外，等于「看不见」），
# 按 min(R,G,B) 算是 0（和黑色文字一样「有墨」），缺一块高亮必须被当作缺内容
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


# 钉住方向对称：只改 (sa & ~near_b) 会漏掉「b 缺字（EmbedPDF 多画）」这一半，a 全、b 缺时也要能查出来
def test_反方向缺字也能过筛查线():
    full = "开卷办公第一期汇报"
    chars = list(full)
    chars[len(chars) // 2] = "　"
    assert isolated_ink_blob(_draw_cjk("".join(chars)), _draw_cjk(full)) >= FLAG_BLOB


# 钉住邻域半径 r=1 的容差下限：整体右移 1px 落在容差内，不能被判成缺字
def test_整体右移一像素不过筛查线():
    text = "开卷办公第一期汇报"
    assert isolated_ink_blob(_draw_cjk(text), _draw_cjk(text, dx=1)) < FLAG_BLOB


# 钉住邻域半径 r=1（不是 r=2）：右移 2px 已经超出容差，必须被判成有差异
def test_整体右移两像素过筛查线():
    text = "开卷办公第一期汇报"
    assert isolated_ink_blob(_draw_cjk(text), _draw_cjk(text, dx=2)) >= FLAG_BLOB


# 钉住局部对比项（(bg - v) > LOCAL）：MuPDF 把 1px 细线画成浅灰，不靠局部对比只看绝对阈值会把它判成单边缺失
def test_细线改成浅灰不过筛查线():
    a = Image.new("RGB", (100, 100), (255, 255, 255))
    ImageDraw.Draw(a).line((10, 50, 90, 50), fill=(0, 0, 0), width=1)
    b = Image.new("RGB", (100, 100), (255, 255, 255))
    ImageDraw.Draw(b).line((10, 50, 90, 50), fill=(185, 185, 185), width=1)
    assert isolated_ink_blob(a, b) < FLAG_BLOB


# 钉住 HYST 滞后带：两引擎抗锯齿/色彩管理把同一块纯色填充算出不同灰度，没有这条带会被判成单边有墨
def test_纯色填充的灰度抖动不过筛查线():
    a = Image.new("RGB", (100, 100), (255, 255, 255))
    ImageDraw.Draw(a).rectangle((10, 10, 89, 89), fill=(120, 200, 130))
    b = Image.new("RGB", (100, 100), (255, 255, 255))
    ImageDraw.Draw(b).rectangle((10, 10, 89, 89), fill=(135, 210, 140))
    assert isolated_ink_blob(a, b) < FLAG_BLOB


# 钉住 exclude_rects 真的会抠掉矩形：isolated_ink_blob 在矩形里的差异要清零，
# 但同一块差异用 linked_ink_blob（只看矩形内部）必须还能查到，不能两边都被静默吞掉
def test_矩形抠除后孤立墨块清零但链接墨块仍查得到():
    full = "开卷办公第一期汇报"
    chars = list(full)
    chars[len(chars) // 2] = "　"
    a = _draw_cjk("".join(chars))
    b = _draw_cjk(full)
    rects = ((0, 0, 320, 50),)
    assert isolated_ink_blob(a, b, exclude_rects=rects) == 0
    assert linked_ink_blob(a, b, rects) >= FLAG_BLOB
