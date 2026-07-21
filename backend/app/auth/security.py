"""Password hashing (argon2) and opaque session-token helpers.

We never store a raw session token: the cookie carries the token, the DB stores
only its SHA-256 hash. A read-only leak of the `sessions` table therefore can't
be replayed as a live login. Passwords use argon2id (memory-hard) via
argon2-cffi's sensible defaults.
"""

from __future__ import annotations

import hashlib
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_ph = PasswordHasher()


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _ph.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    """True when argon2 parameters have changed since this hash was made."""
    return _ph.check_needs_rehash(password_hash)


def generate_session_token() -> str:
    # 256 bits of entropy, URL-safe.
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
