"""校验规则：上游换了文件只报错、不覆盖，要不要重新固定由人决定。"""
import http.client
import json

import fetch_public
from fetch_public import check_entry, sha256

DATA = b"%PDF-1.7 sample"


# 钉住正常路径：已固定且一致
def test_已固定且一致():
    assert check_entry({"sha256": sha256(DATA)}, DATA, pin=False) == ("ok", None)


# 钉住：别改成「不一致就重新固定」，那会让样本悄悄漂移、前后两次报告的数字没法比
def test_上游换了文件即使带pin也只报不一致():
    assert check_entry({"sha256": "0" * 64}, DATA, pin=True) == ("mismatch", None)


# 钉住：没固定过的条目不带 --pin 时要报错，不能当成功
def test_未固定且没带pin时报错():
    assert check_entry({"sha256": None}, DATA, pin=False) == ("unpinned", None)


# 钉住：带 --pin 时返回要写回清单的哈希
def test_未固定带pin时返回要写回的哈希():
    assert check_entry({"sha256": None}, DATA, pin=True) == ("pinned", sha256(DATA))


# 钉住：IncompleteRead 不是 OSError，只 catch OSError 会让整次运行带着栈崩掉
def test_下载中途断开只记失败不崩溃(monkeypatch, tmp_path, capsys):
    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(
        json.dumps([{"id": "flaky", "category": "x", "url": "https://example.invalid/x.pdf", "sha256": None}]),
        encoding="utf-8",
    )
    monkeypatch.setattr(fetch_public, "MANIFEST", manifest_path)
    monkeypatch.setattr(fetch_public.paths, "PUBLIC", tmp_path)
    monkeypatch.setattr(fetch_public.paths, "ensure_dirs", lambda: None)

    def raise_incomplete_read(url):
        raise http.client.IncompleteRead(b"partial")

    monkeypatch.setattr(fetch_public, "download", raise_incomplete_read)
    monkeypatch.setattr("sys.argv", ["fetch_public.py"])

    assert fetch_public.main() == 1
    assert list(tmp_path.iterdir()) == [manifest_path]
    assert "FAIL" in capsys.readouterr().err
