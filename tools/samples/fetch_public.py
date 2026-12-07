"""按清单下载公开样本并校验 SHA256。

- sha256 为 null 的条目：带 --pin 时把下载内容的哈希写回清单（第一次建库用），不带 --pin 则报错。
- 已固定哈希的条目：不一致就报错、不覆盖。上游换了文件，要人来决定要不要重新固定。
"""
import argparse
import hashlib
import http.client
import json
import sys
import urllib.request

import paths

MANIFEST = paths.REPO / "tools" / "samples" / "public_manifest.json"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_entry(entry: dict, data: bytes, pin: bool) -> tuple[str, str | None]:
    """返回 (状态, 要写回的哈希)。状态：ok / pinned / mismatch / unpinned。"""
    digest = sha256(data)
    if entry.get("sha256") is None:
        return ("pinned", digest) if pin else ("unpinned", None)
    return ("ok", None) if entry["sha256"] == digest else ("mismatch", None)


def download(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "kaijuan-office-samples/0.1"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pin", action="store_true", help="给未固定的条目写回哈希")
    args = ap.parse_args()
    paths.ensure_dirs()
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    failures = []
    for entry in manifest:
        target = paths.PUBLIC / f"{entry['id']}.pdf"
        try:
            # URLError、SSLError、超时都是 OSError 的子类；IncompleteRead、RemoteDisconnected
            # 这类断流/协议错误是 http.client.HTTPException 的子类，不是 OSError——两个都要
            # catch，漏掉后者会让断流带着整条栈崩掉 main()，而不是记一行 FAIL 继续跑。
            data = target.read_bytes() if target.exists() else download(entry["url"])
        except (OSError, http.client.HTTPException) as e:
            failures.append(f"{entry['id']}: 下载失败 {e!r}")
            continue
        status, digest = check_entry(entry, data, args.pin)
        if status in ("ok", "pinned"):
            target.write_bytes(data)
            if digest:
                entry["sha256"] = digest
        elif status == "mismatch":
            failures.append(
                f"{entry['id']}: 哈希不一致。本地缓存坏了就删掉 {target} 重跑；"
                f"上游确实换了文件，确认后把清单里这条的 sha256 改成 null 再用 --pin 固定"
            )
        else:   # unpinned
            failures.append(f"{entry['id']}: 清单里还没有哈希，用 --pin 固定")
        print(f"{status:9} {entry['id']}  {len(data):,} bytes")
    if args.pin:
        MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="")
    for f in failures:
        print("FAIL", f, file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
