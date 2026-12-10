from __future__ import annotations

from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa


ROOT = Path(__file__).resolve().parents[1]
PUBLIC_KEY_PATH = ROOT / "app" / "license_service" / "keys" / "public_key.pem"
PRIVATE_KEY_PATH = ROOT / "portal" / "backend" / "keys" / "private_key.pem"


def generate_keypair() -> tuple[bytes, bytes]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    private_bytes = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    public_bytes = key.public_key().public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return public_bytes, private_bytes


def main() -> None:
    public_bytes, private_bytes = generate_keypair()

    PUBLIC_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)
    PRIVATE_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)

    PUBLIC_KEY_PATH.write_bytes(public_bytes)
    PRIVATE_KEY_PATH.write_bytes(private_bytes)
    print(f"Public key stored at {PUBLIC_KEY_PATH}")
    print(f"Private key stored at {PRIVATE_KEY_PATH}")


if __name__ == "__main__":
    main()
