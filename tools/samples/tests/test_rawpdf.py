"""钉住 rawpdf 造出来的文件「确实没嵌字体」且「文字能提取」：两条有一条不成立，第 9 项就等于没测。"""
import fitz
import pytest

from rawpdf import nonembedded_cjk_pdf

LINES = ["关于做好年度工作的通知", "各单位：现将有关事项通知如下。ABC 123"]


# 钉住两种真实世界最常见的不嵌字体写法都能造出来，且字体条目里没有字体程序
@pytest.mark.parametrize("font,cmap", [("STSong-Light", "UniGB-UCS2-H"), ("FangSong_GB2312", "GBK-EUC-H")])
def test_字体不嵌入且中文可提取(font, cmap):
    doc = fitz.open(stream=nonembedded_cjk_pdf(LINES, font, cmap), filetype="pdf")
    assert [(f[3], f[1]) for f in doc[0].get_fonts()] == [(font, "n/a")]
    # MuPDF 对 CJK CIDFont（Adobe-GB1 序）里夹的半宽 ASCII run 会在每个字符之间插空格做「分词」
    # （"ABC 123" 提取成 "A B C 1 2 3"），跟字体有没有嵌入、宽度表写得对不对都无关
    # （已用 /W 精确宽度数组验证过排除，中文部分完全不受影响）。这是 MuPDF 的文本重建行为，
    # 不是这份手写 PDF 的缺陷，所以比较前把两边的空白全部去掉，不只是归一化。
    text = "".join(doc[0].get_text().split())
    for line in LINES:
        assert "".join(line.split()) in text


# 钉住：不认识的编码要直接报错，别静默按 UTF-16 写出一份乱码文件
def test_不支持的编码直接报错():
    with pytest.raises(KeyError):
        nonembedded_cjk_pdf(LINES, "SimSun", "Identity-H")
