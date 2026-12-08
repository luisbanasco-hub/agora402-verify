"""Reads an x402 402: v2 travels in the PAYMENT-REQUIRED header (base64 of JSON), v1 in the body.

It only reads. Nothing here builds, signs or sends a payment, and nothing needs a wallet.
Port of packages/check/src/payment-required.ts.
"""

from __future__ import annotations

import base64
import binascii
import json
import re
from dataclasses import dataclass
from typing import Any, Optional

#: x402 v1 network aliases (only valid inside a v1 402). Testnets map so they can be skipped.
V1_ALIASES: dict[str, str] = {
    "base": "eip155:8453",
    "polygon": "eip155:137",
    "solana": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    "base-sepolia": "eip155:84532",
    "polygon-amoy": "eip155:80002",
    "solana-devnet": "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
    "avalanche-fuji": "eip155:43113",
    "sei-testnet": "eip155:1328",
}

#: Test networks: a payment there proves nothing and is never compared.
TESTNETS: frozenset[str] = frozenset(
    {
        "eip155:84532",
        "eip155:11155111",
        "eip155:80002",
        "eip155:421614",
        "eip155:11155420",
        "eip155:43113",
        "eip155:1328",
        "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
        "solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z",
        "xrpl:1",
        "xrpl:2",
    }
)

_CAIP2 = re.compile(r"[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}")
_BASE64 = re.compile(r"[A-Za-z0-9+/_-]+={0,2}")
#: A real 402 header is a few KB; anything this big is not one.
MAX_PAYMENT_REQUIRED = 65_536
_JS_WS = " \t\n\r\x0b\x0c                 　﻿"


def js_trim(s: str) -> str:
    """``String.prototype.trim``: the same whitespace set as JavaScript."""
    return s.strip(_JS_WS)


@dataclass(frozen=True)
class PaymentOption:
    network: str
    scheme: str
    asset: str
    amount: str
    pay_to: str
    standard: bool


def _is_object(x: Any) -> bool:
    return isinstance(x, dict)


def _decode_base64_json(text: str) -> Any:
    if not _BASE64.fullmatch(text):
        return None
    n = text.replace("-", "+").replace("_", "/").rstrip("=")
    if len(n) % 4 == 1:
        return None
    try:
        raw = base64.b64decode(n + "=" * ((4 - len(n) % 4) % 4), validate=True)
        return json.loads(raw.decode("utf-8"))
    except (binascii.Error, ValueError, UnicodeDecodeError):
        return None


def _to_json(x: Any) -> Optional[dict]:
    if _is_object(x):
        return x
    if not isinstance(x, str):
        return None
    t = js_trim(x)
    if len(t) == 0 or len(t) > MAX_PAYMENT_REQUIRED:
        return None
    if t.startswith("{"):
        try:
            j = json.loads(t)
        except ValueError:
            return None
        return j if _is_object(j) else None
    j = _decode_base64_json(t)
    return j if _is_object(j) else None


def _asset_of(network: str, e: dict, asset: str) -> str:
    if not network.startswith("xrpl:") or asset == "XRP":
        return asset
    extra = e.get("extra")
    return extra["issuer"] if _is_object(extra) and isinstance(extra.get("issuer"), str) else asset


def _is_standard(e: dict, network: str, version: int, scheme: str, amount: str) -> bool:
    if scheme.lower() != "exact":
        return False
    if re.fullmatch(r"0*(\.0*)?", amount):
        return False
    if "maxTimeoutSeconds" in e:
        t = e["maxTimeoutSeconds"]
        if isinstance(t, bool) or not isinstance(t, (int, float)) or not float(t).is_integer() or t <= 0:
            return False
    if "extra" in e and e["extra"] is not None and not _is_object(e["extra"]):
        return False
    extra = e["extra"] if _is_object(e.get("extra")) else {}
    if "paymentFlow" in extra and extra["paymentFlow"] not in ("authorization", "upfront"):
        return False
    if network.startswith("xrpl:"):
        if version != 2:
            return False
        if "areFeesSponsored" in extra and extra["areFeesSponsored"] is not False:
            return False
        if "assetTransferMethod" in extra and extra["assetTransferMethod"] != "sequence":
            return False
        if "destinationTag" in extra:
            tag = extra["destinationTag"]
            if isinstance(tag, bool) or not isinstance(tag, (int, float)) or not float(tag).is_integer() or tag < 0 or tag > 0xFFFFFFFF:
                return False
    return True


def read_payment_required(payment_required: Any) -> Optional[tuple[int, list[PaymentOption]]]:
    """The payment options of a 402, or ``None`` if it is not one. Testnet options are left out.

    ``payment_required`` is what the agent has: the JSON object (v1 or v2), its text, or the value of the
    PAYMENT-REQUIRED header.
    """
    j = _to_json(payment_required)
    if j is None:
        return None
    version = j.get("x402Version")
    if isinstance(version, bool) or version not in (1, 2) or not isinstance(j.get("accepts"), list):
        return None
    version = int(version)
    options: list[PaymentOption] = []
    for e in j["accepts"]:
        if not _is_object(e):
            continue
        amount = e["amount"] if "amount" in e else e.get("maxAmountRequired")
        scheme, asset, pay_to, network = e.get("scheme"), e.get("asset"), e.get("payTo"), e.get("network")
        if not all(isinstance(v, str) for v in (scheme, network, asset, pay_to, amount)):
            continue
        if version == 1 and network in V1_ALIASES:
            network = V1_ALIASES[network]
        if not _CAIP2.fullmatch(network) or network in TESTNETS:
            continue
        options.append(
            PaymentOption(
                network=network,
                scheme=scheme.lower(),
                asset=_asset_of(network, e, asset),
                amount=amount,
                pay_to=pay_to,
                standard=_is_standard(e, network, version, scheme, amount),
            )
        )
    return version, options


def same_address(network: str, a: str, b: str) -> bool:
    """EVM addresses compare without case (checksum is only presentation); the rest, exactly."""
    return a.lower() == b.lower() if network.startswith("eip155:") else a == b


_AMOUNT = re.compile(r"[0-9]+(\.[0-9]+)?")


def compare_amounts(a: str, b: str) -> Optional[int]:
    """Compares two non-negative decimal strings exactly. ``None`` if either is not one."""
    if not _AMOUNT.fullmatch(a) or not _AMOUNT.fullmatch(b):
        return None
    ai, _, af = a.partition(".")
    bi, _, bf = b.partition(".")
    width = max(len(af), len(bf))
    x = int(ai + af.ljust(width, "0"))
    y = int(bi + bf.ljust(width, "0"))
    return 0 if x == y else (1 if x > y else -1)
