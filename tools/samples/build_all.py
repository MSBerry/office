"""一条命令重建整套样本，并写 INDEX.json（每个 PDF 的路径、来源、大小）。

顺序有依赖：gen_signed 要签 gen_generated 产出的 annotated.pdf；
gen_wps 的图文稿复用 gen_generated 的造图函数。
"""
import json
import subprocess
import sys

import paths

STEPS = ["gen_generated.py", "gen_signed.py", "gen_wps.py", "fetch_public.py"]
SOURCES = [("generated", "脚本生成"), ("wps", "WPS 导出"), ("public", "公开下载"), ("scans", "合成扫描件")]


def main() -> int:
    paths.ensure_dirs()
    here = paths.REPO / "tools" / "samples"
    for step in STEPS:
        print(f"== {step}", flush=True)
        rc = subprocess.call([sys.executable, str(here / step)])
        if rc != 0:
            print(f"{step} 失败（退出码 {rc}），INDEX.json 不更新", file=sys.stderr)
            return rc
    index = []
    for sub, source in SOURCES:
        for f in sorted((paths.ROOT / sub).glob("*.pdf")):
            index.append({"path": f.relative_to(paths.ROOT).as_posix(), "source": source,
                          "bytes": f.stat().st_size})
    paths.INDEX.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8", newline="")
    print(f"INDEX.json：{len(index)} 个 PDF")
    return 0


if __name__ == "__main__":
    sys.exit(main())
