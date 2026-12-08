"""The signed list (``lista-firmada/v1``): every endpoint Agora402 measured, with its last measured price
and payTo, signed by Agora402 and valid for 24 hours. Download it once a day and check each 402 against it
locally: neither the URL nor the 402 leaves the agent's process.

Verification, without network (port of packages/check/src/list.ts):
  1. the envelope is a compact JWS (``{format:"jws", signature}``), ``alg: EdDSA``, with a ``kid`` among the
     accepted keys, and the Ed25519 signature verifies;
  2. the signed content is an ``agora402/lista-firmada/v1`` from the key's issuer, not expired and not
     issued in the future;
  3. every row, written as a canonical line (sorted keys, no spaces), hashed with SHA-256, gives the signed
     RFC 9162 Merkle root, and the row count matches.
The Bitcoin anchoring of that root is not checked here.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional, Union

from . import ed25519

#: Agora402's published signing key (https://agora402.com/.well-known/agora402/llave.json). It signs; it controls no wallet.
AGORA402_PUBLIC_KEY: dict[str, str] = {"kid": "did:web:agora402.com#llave-1", "x": "d8Rv7zfvSu3SAqXszKo4YZtUQzrEcdFoPZcRnbd020k"}

LIST_SCHEMA = "agora402/lista-firmada/v1"
#: Clock skew tolerated on ``issuedAt``.
CLOCK_SKEW_S = 5 * 60
_MAX_SAFE = 2**53 - 1
_HEX64 = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True)
class VerifiedList:
    content: dict
    rows: list


@dataclass(frozen=True)
class ListFailure:
    failure: str
    detail: str
    ok: bool = False


ListResult = Union[VerifiedList, ListFailure]


def from_base64url(t: str) -> bytes:
    if not re.fullmatch(r"[A-Za-z0-9_-]*", t):
        raise ValueError("invalid base64url")
    if len(t) % 4 == 1:
        raise ValueError("invalid base64url")
    try:
        return base64.b64decode(t.replace("-", "+").replace("_", "/") + "=" * ((4 - len(t) % 4) % 4), validate=True)
    except binascii.Error as e:
        raise ValueError("invalid base64url") from e


def _js_string(s: str) -> str:
    # JSON.stringify of a string: only ", \ and control characters escaped; the rest verbatim (UTF-8).
    out = ['"']
    for ch in s:
        o = ord(ch)
        if ch == '"':
            out.append('\\"')
        elif ch == "\\":
            out.append("\\\\")
        elif ch == "\b":
            out.append("\\b")
        elif ch == "\f":
            out.append("\\f")
        elif ch == "\n":
            out.append("\\n")
        elif ch == "\r":
            out.append("\\r")
        elif ch == "\t":
            out.append("\\t")
        elif o < 0x20 or 0xD800 <= o <= 0xDFFF:
            out.append(f"\\u{o:04x}")
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def _utf16_key(s: str) -> list[int]:
    b = s.encode("utf-16-be", "surrogatepass")
    return [int.from_bytes(b[i : i + 2], "big") for i in range(0, len(b), 2)]


def canonical_line(v: Any) -> str:
    """Sorted keys (UTF-16 code order), no spaces, integers only. Same as Agora402's sondeo and registry."""
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, str):
        return _js_string(v)
    if isinstance(v, (int, float)):
        if isinstance(v, float):
            if not v.is_integer():
                raise ValueError(f"canonical line: integers only, got {v}")
            v = int(v)
        if abs(v) > _MAX_SAFE:
            raise ValueError(f"canonical line: integers only, got {v}")
        return str(v)
    if isinstance(v, list):
        return "[" + ",".join(canonical_line(x) for x in v) + "]"
    if isinstance(v, dict):
        keys = sorted(v.keys(), key=_utf16_key)
        return "{" + ",".join(f"{_js_string(k)}:{canonical_line(v[k])}" for k in keys) + "}"
    raise ValueError(f"canonical line: unsupported type {type(v).__name__}")


def _sha256(b: bytes) -> bytes:
    return hashlib.sha256(b).digest()


def _mth(leaves: list[bytes]) -> bytes:
    """RFC 9162 §2.1: leaf = SHA-256(0x00 || h), node = SHA-256(0x01 || left || right)."""
    if not leaves:
        return _sha256(b"")
    if len(leaves) == 1:
        return _sha256(b"\x00" + leaves[0])
    k = 1
    while k * 2 < len(leaves):
        k *= 2
    return _sha256(b"\x01" + _mth(leaves[:k]) + _mth(leaves[k:]))


def rows_root(rows: list) -> str:
    """The Merkle root (hex) of the rows, in order: what the signature covers."""
    return _mth([_sha256(canonical_line(r).encode("utf-8")) for r in rows]).hex()


def _int(x: Any) -> bool:
    if isinstance(x, bool):
        return False
    if isinstance(x, float):
        return x.is_integer() and 0 <= x <= _MAX_SAFE
    return isinstance(x, int) and 0 <= x <= _MAX_SAFE


def _is_content(c: dict) -> bool:
    r = c.get("registro", "__missing__")
    registro_ok = r is None or (isinstance(r, dict) and _int(r.get("evento")) and isinstance(r.get("hash"), str) and bool(_HEX64.fullmatch(r["hash"])))
    return (
        c.get("version") == 1
        and not isinstance(c.get("version"), bool)
        and c.get("esquema") == LIST_SCHEMA
        and isinstance(c.get("emisor"), str)
        and _int(c.get("issuedAt"))
        and _int(c.get("validUntil"))
        and _int(c.get("filas"))
        and isinstance(c.get("raiz"), str)
        and bool(_HEX64.fullmatch(c["raiz"]))
        and c.get("sanciones") in ("consultadas", "sin_lista")
        and registro_ok
    )


def _is_row(x: Any) -> bool:
    if not isinstance(x, dict):
        return False
    med = x.get("medicion", "__missing__")
    en = x.get("en", "__missing__")
    opciones = x.get("opciones")
    return (
        isinstance(x.get("servicio_id"), str)
        and isinstance(x.get("url"), str)
        and isinstance(x.get("estado"), str)
        and x.get("fuente") in ("sondeo", "ficha")
        and (med is None or (isinstance(med, str) and bool(_HEX64.fullmatch(med))))
        and (en is None or isinstance(en, str))
        and isinstance(opciones, list)
        and all(
            isinstance(o, dict)
            and all(isinstance(o.get(k), str) for k in ("red", "activo", "monto", "pay_to", "scheme"))
            and ("sancionado" not in o or o["sancionado"] is True)
            for o in opciones
        )
    )


def verify_jws(envelope: Any, keys: list[dict]) -> Union[tuple[str, dict], ListFailure]:
    """Checks a ``{format:"jws", signature}`` envelope: shape, EdDSA, accepted ``kid``, Ed25519 signature."""

    def bad(detail: str) -> ListFailure:
        return ListFailure("malformed", detail)

    if not isinstance(envelope, dict) or envelope.get("format") != "jws" or not isinstance(envelope.get("signature"), str):
        return bad('not a {format:"jws", signature} envelope')
    parts = envelope["signature"].split(".")
    if len(parts) != 3:
        return bad("not a compact JWS")
    try:
        header = json.loads(from_base64url(parts[0]).decode("utf-8"))
        payload = json.loads(from_base64url(parts[1]).decode("utf-8"))
        signature = from_base64url(parts[2])
    except (ValueError, UnicodeDecodeError):
        return bad("unreadable header, payload or signature")
    if not isinstance(header, dict) or not isinstance(payload, dict):
        return bad("header or payload is not an object")
    if header.get("alg") != "EdDSA":
        return ListFailure("algorithm_not_allowed", f"alg {header.get('alg')}; only EdDSA")
    key = next((k for k in keys if k.get("kid") == header.get("kid")), None)
    if key is None:
        return ListFailure("unknown_key", f"kid {header.get('kid')} is not an accepted key")
    try:
        valid = ed25519.verify(from_base64url(key["x"]), f"{parts[0]}.{parts[1]}".encode("utf-8"), signature)
    except Exception:
        valid = False
    if not valid:
        return ListFailure("bad_signature", "the Ed25519 signature does not verify with that key")
    return key["kid"], payload


def _epoch(now: Optional[datetime]) -> int:
    t = now or datetime.now(timezone.utc)
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return int(t.timestamp() // 1)


def verify_list(response: Any, keys: Optional[list[dict]] = None, now: Optional[datetime] = None) -> ListResult:
    """Verifies a ``GET /v1/lista-firmada`` response (or ``{lista, filas}``), offline."""
    if not isinstance(response, dict):
        return ListFailure("malformed", "the list is not an object")
    if response.get("lista") is None:
        return ListFailure("unsigned", "the list came without a signature")
    j = verify_jws(response["lista"], keys if keys is not None else [AGORA402_PUBLIC_KEY])
    if isinstance(j, ListFailure):
        return j
    kid, c = j
    if not _is_content(c):
        return ListFailure("not_a_list", f"the payload is not a {LIST_SCHEMA}")
    if not kid.startswith(f"{c['emisor']}#"):
        return ListFailure("unknown_key", f"key {kid} is not from issuer {c['emisor']}")
    n = _epoch(now)
    if n > c["validUntil"]:
        return ListFailure("expired", f"expired at {datetime.fromtimestamp(c['validUntil'], timezone.utc).isoformat()}")
    if c["issuedAt"] > n + CLOCK_SKEW_S:
        return ListFailure("issued_in_the_future", f"issuedAt {c['issuedAt']} > now {n}")
    rows = response.get("filas")
    if not isinstance(rows, list) or not all(_is_row(r) for r in rows):
        return ListFailure("rows_do_not_match", "rows missing or malformed")
    try:
        root = rows_root(rows)
    except ValueError:
        return ListFailure("rows_do_not_match", "a row is not canonical")
    if len(rows) != c["filas"] or root != c["raiz"]:
        return ListFailure("rows_do_not_match", "the rows do not give the signed root")
    return VerifiedList(content=c, rows=rows)
