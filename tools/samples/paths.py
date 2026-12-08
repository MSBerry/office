"""样本语料的目录与字体约定。样本不进仓库，放 KAIJUAN_SAMPLES 指的目录（默认 F:/tmp/kaijuan-samples）。"""
import os
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
ROOT = pathlib.Path(os.environ.get("KAIJUAN_SAMPLES", r"F:\tmp\kaijuan-samples"))
GENERATED = ROOT / "generated"
WPS = ROOT / "wps"
PUBLIC = ROOT / "public"
SCANS = ROOT / "scans"
INDEX = ROOT / "INDEX.json"

# 合成扫描件排版用 Noto（PIL 画图，不涉及 PDF 嵌入）。
NOTO_SANS_SC = REPO / "node_modules" / "@embedpdf" / "fonts-sc" / "fonts" / "NotoSansHans-Regular.otf"
# PDF 里写中文用系统黑体：⚠️ 别换成 Noto 的 OTF，PyMuPDF 子集化它会报 Reserved charstring byte，
# 整套 8 MB 原样嵌进每个文件。系统字体只在本机生成样本，样本不分发。
SIMHEI = pathlib.Path(r"C:\Windows\Fonts\simhei.ttf")
SIMSUN = pathlib.Path(r"C:\Windows\Fonts\simsun.ttc")


def ensure_dirs() -> None:
    for d in (GENERATED, WPS, PUBLIC, SCANS):
        d.mkdir(parents=True, exist_ok=True)
