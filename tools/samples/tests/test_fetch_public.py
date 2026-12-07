"""校验规则：上游换了文件只报错、不覆盖，要不要重新固定由人决定。"""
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
