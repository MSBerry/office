"""合成扫描件必须可重建：同一种子、同一输入，每次的字节都一样，否则 OCR 基准会随重建漂移。"""
import io

from PIL import Image

import paths
from scan import A4_300DPI, degrade, lines_for_page, render_page


# 钉住可重建：重跑 build_all 不应让第 7 项的数字变
def test_同一种子退化结果逐字节相同():
    page = render_page(["测试一行"], paths.NOTO_SANS_SC)
    assert degrade(page, seed=7) == degrade(page, seed=7)


# 钉住种子真的生效：别把随机数写死成常量，那样 20 页都是同一种退化
def test_不同种子退化结果不同():
    page = render_page(["测试一行"], paths.NOTO_SANS_SC)
    assert degrade(page, seed=7) != degrade(page, seed=8)


# 钉住：字真的画上去了，且退化后还是 A4 300 DPI 的尺寸
def test_退化后尺寸不变且确实有字():
    page = render_page(["测试一行"], paths.NOTO_SANS_SC)
    assert page.getextrema()[0] < 50
    assert Image.open(io.BytesIO(degrade(page, seed=1))).size == A4_300DPI


# 钉住：每页取行可重建，且一页里不重复取同一行（重复行会让字错误率看起来更好）
def test_每页取行可重建且不重复():
    corpus = [f"第{i}行" for i in range(100)]
    assert lines_for_page(corpus, 3) == lines_for_page(corpus, 3)
    assert len(set(lines_for_page(corpus, 3))) == 28
