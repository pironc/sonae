"""Time-ordered UUIDv7 primary keys (RFC 9562).

uuid7 keeps the randomness/non-enumerability of uuid4 but prefixes it with a
millisecond timestamp, so freshly-inserted rows land next to each other in the
B-tree index instead of scattering across it (far better insert locality than
uuid4). Safe to expose in URLs, and naturally sortable by creation time.

Postgres only gained a native uuidv7() in v18; we generate it in Python so the
scheme is identical regardless of server version.
"""

from __future__ import annotations

import os
import time
import uuid


def uuid7() -> uuid.UUID:
    # 48-bit Unix time in ms | 4-bit version | 12-bit rand | 2-bit variant | 62-bit rand
    unix_ms = time.time_ns() // 1_000_000
    rand = os.urandom(10)
    b = bytearray(16)
    b[0:6] = unix_ms.to_bytes(6, "big")
    b[6] = 0x70 | (rand[0] & 0x0F)  # version 7
    b[7] = rand[1]
    b[8] = 0x80 | (rand[2] & 0x3F)  # variant 0b10
    b[9:16] = rand[3:10]
    return uuid.UUID(bytes=bytes(b))
