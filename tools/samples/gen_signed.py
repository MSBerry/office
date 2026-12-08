"""带数字签名的样本：pyHanko + 每次新生成的自签证书。

第 5 项附带验证「只加批注的增量保存不破坏原签名」要用它。
签的是 annotated.pdf（PyMuPDF 输出，结构干净），所以必须先跑 gen_generated.py。
用的是不限制后续编辑的普通签名（没有 /DocMDP）：第 5 项要在这份文件上加批注再增量保存，
改成证书签名（P=1）会让 EmbedPDF 拒绝写入。
"""
import datetime
import pathlib

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import signers

import paths


def _self_signed(directory: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Kaijuan Test Signer")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=3650))
            .sign(key, hashes.SHA256()))
    key_path = directory / "signer-key.pem"
    cert_path = directory / "signer-cert.pem"
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                           serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return key_path, cert_path


def main() -> None:
    paths.ensure_dirs()
    key_path, cert_path = _self_signed(paths.GENERATED)
    signer = signers.SimpleSigner.load(key_file=str(key_path), cert_file=str(cert_path))
    with open(paths.GENERATED / "annotated.pdf", "rb") as inf:
        # ⚠️ 别去掉 strict=False：annotated.pdf（PyMuPDF 输出）xref 里对象 0 的自由链表头
        # 写成 6 位的 "65536 f"，不是规范要求的定长 5 位 "65535 f"，严格模式会直接报错拒读。
        writer = IncrementalPdfFileWriter(inf, strict=False)
        meta = signers.PdfSignatureMetadata(field_name="Signature1")
        with open(paths.GENERATED / "signed.pdf", "wb") as outf:
            signers.sign_pdf(writer, meta, signer=signer, output=outf)
    print("generated/signed.pdf", (paths.GENERATED / "signed.pdf").stat().st_size, "bytes")


if __name__ == "__main__":
    main()
