from __future__ import annotations

import hashlib
import sys
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

if __package__ in {None, ""}:  # Support running as "python keygen.py"
    sys.path.append(str(Path(__file__).resolve().parent))
    from config import PRIVATE_KEY_PATH, is_production, read_private_key_bytes  # type: ignore
else:
    from .config import PRIVATE_KEY_PATH, is_production, read_private_key_bytes

PUBLIC_KEY_TARGET = Path(__file__).resolve().parents[2] / "app" / "license_service" / "keys" / "public_key.pem"


class SigningKeyMissingError(RuntimeError):
    pass


def public_key_fingerprint(private_key: rsa.RSAPrivateKey) -> str:
    """SHA-256 of the DER SubjectPublicKeyInfo (compare with the client's embedded key)."""
    der = private_key.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return hashlib.sha256(der).hexdigest()


def _write_keypair(private_key: rsa.RSAPrivateKey) -> None:
    PRIVATE_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)

    private_bytes = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    PRIVATE_KEY_PATH.write_bytes(private_bytes)
    _copy_public_key(private_key)


def _copy_public_key(private_key: rsa.RSAPrivateKey) -> None:
    try:
        PUBLIC_KEY_TARGET.parent.mkdir(parents=True, exist_ok=True)
        public_bytes = private_key.public_key().public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        PUBLIC_KEY_TARGET.write_bytes(public_bytes)
    except OSError as exc:  # read-only deploy filesystem: not fatal
        print(f"[keygen] could not write public key copy: {exc}")


def ensure_keys() -> None:
    """Load the license signing key, generating one ONLY for local development.

    In production (ENV/APP_ENV=production, or running on Render) a missing key is
    fatal: silently generating a new key would make every issued license token
    unverifiable by the desktop app's embedded public key.
    """
    pem = read_private_key_bytes()
    if pem is not None:
        private_key = serialization.load_pem_private_key(pem, password=None)
        if not is_production() and not PUBLIC_KEY_TARGET.exists():
            _copy_public_key(private_key)  # type: ignore[arg-type]
        print("[keygen] license signing key loaded; "
              f"public key sha256={public_key_fingerprint(private_key)}")  # type: ignore[arg-type]
        return

    if is_production():
        raise SigningKeyMissingError(
            f"License signing key not found at {PRIVATE_KEY_PATH}. Refusing to start in production "
            "(a new key would invalidate every license). Set PRIVATE_KEY_PEM to the key's PEM text, "
            "mount it as /etc/secrets/private_key.pem, or set PRIVATE_KEY_PATH."
        )

    print(f"[keygen] WARNING: no signing key at {PRIVATE_KEY_PATH}; generating a DEV key. Tokens signed "
          "with it will NOT verify in the desktop app (it embeds the production public key).")
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    _write_keypair(private_key)
    print(f"[keygen] dev signing key public key sha256={public_key_fingerprint(private_key)}")


if __name__ == "__main__":
    ensure_keys()
