"""一条命令重建整套样本，并写 INDEX.json（每个 PDF 的路径、来源、大小）。

顺序有依赖：gen_signed 要签 gen_generated 产出的 annotated.pdf；
gen_wps 的图文稿复用 gen_generated 的造图函数。
"""
import json
import shutil
import subprocess
import sys

import paths

STEPS = ["gen_generated.py", "gen_signed.py", "gen_wps.py", "fetch_public.py"]
SOURCES = [("generated", "脚本生成"), ("wps", "WPS 导出"), ("public", "公开下载"), ("scans", "合成扫描件")]

# generated/wps/scans 每次全删重生成，不然某个生成器不再产出某个文件时，
# 旧文件会一直躺在目录里被当成「当前样本」写进 INDEX.json。
# public 不删：它是 SHA 校验过的下载缓存，fetch_public 自己会验完整性，
# 每次重建都重下 15 个文件没有意义。
DIRS_TO_WIPE = [paths.GENERATED, paths.WPS, paths.SCANS]


def _check_root_safe_to_wipe() -> None:
    """删前防一次 KAIJUAN_SAMPLES 配错：路径太浅（像 F:\\ 或 F:\\tmp）或者落进仓库，都拒绝执行。"""
    root = paths.ROOT.resolve()
    if len(root.parts) < 3:
        raise SystemExit(f"KAIJUAN_SAMPLES={root} 看起来太浅（像盘根或 F:\\tmp），拒绝删除，请指到样本专用目录")
    if root == paths.REPO or paths.REPO in root.parents:
        raise SystemExit(f"KAIJUAN_SAMPLES={root} 落在仓库 {paths.REPO} 里，拒绝删除")


def main() -> int:
    _check_root_safe_to_wipe()
    for d in DIRS_TO_WIPE:
        if d.exists():
            shutil.rmtree(d)  # 不吞异常：锁住的文件要让 build 炸出来，别悄悄留着变成下次的脏数据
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
