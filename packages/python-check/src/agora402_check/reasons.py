"""Why a check is not ``yes``. The ``no`` reasons outrank the ``review`` ones.

Same codes as @agora402/check (packages/check/src/reasons.ts), which map one to one to Agora402's.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional

Decision = Literal["yes", "review", "no"]

REASONS: dict[str, dict[str, str]] = {
    "payee_sanctioned": {"decision": "no", "message": "A payTo in the 402 matches a sanctions list."},
    "payee_changed": {
        "decision": "no",
        "message": "The 402's payTo is not the one Agora402 measured for this endpoint and network: the cheapest sign of a hijacked endpoint.",
    },
    "service_suspended": {"decision": "no", "message": "Agora402 suspended this service under a public rule."},
    "price_increased": {"decision": "review", "message": "The 402 asks for more than the last measured price on that network and asset."},
    "payee_changed_recently": {"decision": "review", "message": "The payTo of this service changed in the last few days: confirm the seller announced it."},
    "unknown_endpoint": {"decision": "review", "message": "This URL is not an endpoint Agora402 measured: there is nothing to compare against."},
    "no_payable_options": {"decision": "review", "message": "The 402 has no readable payment option on a mainnet network."},
    "no_reference": {"decision": "review", "message": "The endpoint is known, but nothing was measured on the network and asset of this 402."},
    "unusual_option": {
        "decision": "review",
        "message": "An option in the 402 uses a scheme or parameters Agora402 does not measure (not `exact`, zero amount, odd timeout or flow, bad checksum).",
    },
    "service_inactive": {"decision": "review", "message": "The service is listed as retired or not responding."},
    "list_expired": {"decision": "review", "message": "The signed list expired: download today's list before relying on it."},
    "list_unavailable": {"decision": "review", "message": "The signed list could not be downloaded or did not verify."},
    "agora402_unreachable": {"decision": "review", "message": "Agora402 could not be reached or gave an unexpected answer."},
    "request_rejected": {"decision": "review", "message": "Agora402 could not read this URL or this 402."},
    "other": {"decision": "review", "message": "Agora402 gave a reason this version of the package does not know."},
}

#: Agora402's codes (Spanish, as served by ``conviene_pagar`` and used by the signed-list hook).
AGORA402_CODES: dict[str, str] = {
    "destino_sancionado": "payee_sanctioned",
    "destino_distinto": "payee_changed",
    "destino_fuera_de_lista": "payee_changed",
    "servicio_suspendido": "service_suspended",
    "precio_subio": "price_increased",
    "destino_cambio_reciente": "payee_changed_recently",
    "servicio_desconocido": "unknown_endpoint",
    "servicio_fuera_de_lista": "unknown_endpoint",
    "sin_opciones_pagables": "no_payable_options",
    "sin_referencia": "no_reference",
    "servicio_inactivo": "service_inactive",
    "lista_vencida": "list_expired",
}


@dataclass(frozen=True)
class Reason:
    code: str
    decision: Literal["review", "no"]
    message: str
    #: The code as Agora402 wrote it (online mode), e.g. ``destino_distinto``.
    agora402_code: Optional[str] = None

    def to_dict(self) -> dict:
        d = {"code": self.code, "decision": self.decision, "message": self.message}
        if self.agora402_code is not None:
            d["agora402Code"] = self.agora402_code
        return d


def reason(code: str, *, message: Optional[str] = None, agora402_code: Optional[str] = None, decision: Optional[str] = None) -> Reason:
    base = REASONS[code]
    return Reason(code=code, decision=decision or base["decision"], message=message if message is not None else base["message"], agora402_code=agora402_code)  # type: ignore[arg-type]


def decide(reasons: list[Reason]) -> Decision:
    """The worst decision wins; with no reasons, ``yes`` (nothing measured says otherwise; not a guarantee)."""
    if any(r.decision == "no" for r in reasons):
        return "no"
    return "review" if reasons else "yes"


def _utf16_key(s: str) -> list[int]:
    # JS compares strings by UTF-16 code units; codes are ASCII, but keep the same order anyway.
    b = s.encode("utf-16-be")
    return [int.from_bytes(b[i : i + 2], "big") for i in range(0, len(b), 2)]


def sort_reasons(reasons: list[Reason]) -> list[Reason]:
    """``no`` first, then by code, without duplicates."""
    seen: set[str] = set()
    unique: list[Reason] = []
    for r in reasons:
        k = f"{r.code}|{r.agora402_code or ''}"
        if k in seen:
            continue
        seen.add(k)
        unique.append(r)
    return sorted(unique, key=lambda r: (r.decision != "no", _utf16_key(r.code)))
