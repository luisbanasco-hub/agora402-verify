"""Framework-agnostic tools, the same ones @agora402/check defines (packages/check/src/tools.ts):

  check_x402_payment  «should I pay this 402?», the same answer as :func:`check_before_paying`.
  find_x402_service   searches Agora402's catalog (``GET /v1/servicios``), read-only and free.

Each has a name, a description for the model, a JSON Schema for its input and a ``run_*`` function that
never raises. :func:`check_x402_payment` and :func:`find_x402_service` are the same tools as plain typed
functions, ready to be wrapped by any agent framework (LangChain ``@tool``, CrewAI, OpenAI Agents SDK
``function_tool``, …). They read the 402 and answer: they never touch money, keys or signatures.
"""

from __future__ import annotations

import re
from typing import Any, Optional
from urllib.parse import quote

from .check import DEFAULT_BASE_URL, DEFAULT_TIMEOUT_S, Check, Checker, Transport, _json_or_none, default_transport

CHECK_TOOL_NAME = "check_x402_payment"
FIND_TOOL_NAME = "find_x402_service"
SEARCH_PATH = "/v1/servicios"
QUERY_MAX = 200
LIMIT_MAX = 50
LIMIT_DEFAULT = 5

CHECK_TOOL: dict = {
    "name": CHECK_TOOL_NAME,
    "description": (
        "Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it. Agora402 compares the 402 with the price and payTo it measured for that endpoint, sealed in Bitcoin. "
        "Answers `decision`: `no` (do not pay: the payTo changed, is sanctioned, or the service is suspended), `review` (do not pay automatically: the price went up, the endpoint is unknown, or there was no answer) or `yes` (nothing measured says otherwise; not a guarantee). "
        "It only reads the 402: it never pays, signs or sees a wallet."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "The URL that answered 402, exactly as called (https)."},
            "paymentRequired": {
                "type": "string",
                "description": "The 402 exactly as received: the value of the PAYMENT-REQUIRED header (x402 v2), or the JSON body (x402 v1).",
            },
        },
        "required": ["url", "paymentRequired"],
        "additionalProperties": False,
    },
}

FIND_TOOL: dict = {
    "name": FIND_TOOL_NAME,
    "description": (
        "Search Agora402's catalog of x402 services (APIs that charge per call). Results are ordered by quality, from reviews of purchases verified on-chain, and carry the measured price, networks and uptime. "
        "Read-only and free. Check each 402 with check_x402_payment before paying it."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "maxLength": QUERY_MAX, "description": "What the service should do, in plain words (English or Spanish)."},
            "networks": {"type": "array", "items": {"type": "string"}, "description": 'Only services payable on these CAIP-2 networks, e.g. ["eip155:8453"] for Base.'},
            "maxPriceUsd": {"type": "string", "pattern": "^[0-9]+(\\.[0-9]+)?$", "description": 'Maximum price per call in US dollars, as a decimal string ("0.01").'},
            "limit": {"type": "integer", "minimum": 1, "maximum": LIMIT_MAX, "description": f"How many results (default {LIMIT_DEFAULT})."},
        },
        "required": ["query"],
        "additionalProperties": False,
    },
}

ADVICE: dict[str, str] = {
    "yes": "Nothing Agora402 measured says otherwise; you may pay. It is not a guarantee.",
    "review": "Do not pay automatically: tell the user what changed and pay only if they confirm.",
    "no": "Do not pay this 402.",
}


def to_tool_result(c: Check) -> dict:
    return {
        "decision": c.decision,
        "advice": ADVICE[c.decision],
        "reasons": [{"code": r.code, "decision": r.decision, "message": r.message} for r in c.reasons],
        "url": c.url,
        "mode": c.mode,
    }


def run_check_tool(input: Any, *, checker: Optional[Checker] = None, **options: Any) -> dict:  # noqa: A002
    """check_x402_payment. Never raises: an unreadable input is ``review``, like every other failure.

    ``options`` are those of :class:`Checker` (mode, base_url, timeout, keys, list, now, transport).
    """
    i = input if isinstance(input, dict) else {}
    url = i["url"] if isinstance(i.get("url"), str) else ""
    pr = i["paymentRequired"] if i.get("paymentRequired") is not None else i.get("payment_required")
    c = checker or Checker(**options)
    return to_tool_result(c.check(url, pr))


_DECIMAL = re.compile(r"[0-9]+(\.[0-9]+)?")
_FORM_SAFE = frozenset(b"*-._0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")


def _form_encode(s: str) -> str:
    """application/x-www-form-urlencoded exactly as WHATWG URLSearchParams writes it."""
    out = []
    for b in s.encode("utf-8", "surrogatepass"):
        if b in _FORM_SAFE:
            out.append(chr(b))
        elif b == 0x20:
            out.append("+")
        else:
            out.append(f"%{b:02X}")
    return "".join(out)


def _js_trim(s: str) -> str:
    from .payment_required import js_trim

    return js_trim(s)


def _is_int(x: Any) -> bool:
    if isinstance(x, bool):
        return False
    return isinstance(x, int) or (isinstance(x, float) and x.is_integer())


def search_params(input: Any, sponsored: bool = False) -> "list[tuple[str, str]] | str":  # noqa: A002
    """The query of ``GET /v1/servicios`` as (name, value) pairs, or why the input is not valid."""
    i = input if isinstance(input, dict) else {}
    query = _js_trim(i["query"]) if isinstance(i.get("query"), str) else ""
    if not query:
        return "`query` is required."
    if len(query.encode("utf-16-le", "surrogatepass")) // 2 > QUERY_MAX:
        return f"`query` is longer than {QUERY_MAX} characters."
    p: list[tuple[str, str]] = [("consulta", query)]
    if "networks" in i:
        n = i["networks"]
        if not isinstance(n, list) or not n or not all(isinstance(x, str) and _js_trim(x) != "" for x in n):
            return "`networks` must be a non-empty list of CAIP-2 strings."
        p.append(("redes", ",".join(_js_trim(x) for x in n)))
    if "maxPriceUsd" in i:
        if not isinstance(i["maxPriceUsd"], str) or not _DECIMAL.fullmatch(i["maxPriceUsd"]):
            return '`maxPriceUsd` must be a decimal string such as "0.01".'
        p.append(("precio_max_usd", i["maxPriceUsd"]))
    limit = i["limit"] if "limit" in i else LIMIT_DEFAULT
    if not _is_int(limit) or limit < 1 or limit > LIMIT_MAX:
        return f"`limit` must be an integer from 1 to {LIMIT_MAX}."
    p.append(("limite", str(int(limit))))
    p.append(("patrocinados", "true" if sponsored else "false"))
    return p


def query_string(params: "list[tuple[str, str]]") -> str:
    return "&".join(f"{_form_encode(k)}={_form_encode(v)}" for k, v in params)


def _s(x: Any, d: str = "") -> str:
    return x if isinstance(x, str) else d


def _num(x: Any) -> Optional[float]:
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return None
    return x if x == x and x not in (float("inf"), float("-inf")) else None


def read_search_answer(body: Any, base_url: str, sponsored: bool = False) -> dict:
    """Reads a ``/v1/servicios`` answer into the tool's result. Anything unexpected is ``agora402_unreachable``."""
    if not isinstance(body, dict) or not isinstance(body.get("resultados"), list) or _num(body.get("total")) is None:
        return {"ok": False, "error": "agora402_unreachable", "message": "Agora402 answered something that is not a search result."}
    results = []
    for r in body["resultados"]:
        if not isinstance(r, dict) or not isinstance(r.get("servicio_id"), str):
            continue
        v = r["vendedor"] if isinstance(r.get("vendedor"), dict) else {}
        rep = r["reputacion"] if isinstance(r.get("reputacion"), dict) else {}
        obs = r["observado"] if isinstance(r.get("observado"), dict) else {}
        results.append(
            {
                "serviceId": r["servicio_id"],
                "name": _s(r.get("nombre")),
                "description": _s(r.get("descripcion")),
                "category": _s(r.get("categoria")),
                "seller": {"name": _s(v.get("nombre")), "domain": _s(v.get("dominio")), "verified": v.get("verificado") is True},
                "minPriceUsd": r["precio_min_usd"] if isinstance(r.get("precio_min_usd"), str) else None,
                "networks": [x for x in r["redes"] if isinstance(x, str)] if isinstance(r.get("redes"), list) else [],
                "quality": _num(rep.get("Q")),
                "reputation": _s(rep.get("estado"), "evidencia_insuficiente"),
                "verifiedDelivery": obs.get("entrega_verificada") is True,
                "successRate30d": _num(obs.get("tasa_de_exito_30d")),
                "latencyMsP50": _num(obs.get("latencia_ms_p50")),
                "details": f"{base_url}{SEARCH_PATH}/{quote(r['servicio_id'], safe=chr(33) + chr(39) + '()*~')}",
            }
        )
    out: dict = {"ok": True, "total": body["total"], "results": results}
    if sponsored and isinstance(body.get("patrocinados"), list):
        out["sponsored"] = body["patrocinados"]
    return out


def run_find_tool(
    input: Any,  # noqa: A002
    *,
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = DEFAULT_TIMEOUT_S,
    transport: Optional[Transport] = None,
    sponsored: bool = False,
    **_ignored: Any,
) -> dict:
    """find_x402_service. Never raises."""
    base = base_url.rstrip("/")
    p = search_params(input, sponsored)
    if isinstance(p, str):
        return {"ok": False, "error": "invalid_input", "message": p}
    t = transport or default_transport()
    try:
        status, raw = t("GET", f"{base}{SEARCH_PATH}?{query_string(p)}", {"accept": "application/json"}, None, timeout)
    except Exception:
        return {"ok": False, "error": "agora402_unreachable", "message": "Agora402 could not be reached."}
    if not 200 <= status < 300:
        return {"ok": False, "error": "agora402_unreachable", "message": f"Agora402 answered HTTP {status}."}
    body = _json_or_none(raw)
    if body is None:
        return {"ok": False, "error": "agora402_unreachable", "message": "Agora402 could not be reached."}
    return read_search_answer(body, base, sponsored)


# --- plain functions, for any framework that turns a typed function into a tool ----------------------

_default_checker: Optional[Checker] = None


def check_x402_payment(url: str, payment_required: str) -> dict:
    """Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it.

    Agora402 compares the 402 with the price and payTo it measured for that endpoint, sealed in Bitcoin.
    Returns ``decision``: ``no`` (do not pay: the payTo changed, is sanctioned, or the service is suspended),
    ``review`` (do not pay automatically: the price went up, the endpoint is unknown, or there was no answer)
    or ``yes`` (nothing measured says otherwise; not a guarantee), with ``advice`` and ``reasons``.
    It only reads the 402: it never pays, signs or sees a wallet.

    Args:
        url: The URL that answered 402, exactly as called (https).
        payment_required: The 402 exactly as received: the value of the PAYMENT-REQUIRED header (x402 v2),
            or the JSON body (x402 v1).
    """
    global _default_checker
    if _default_checker is None:
        _default_checker = Checker()
    return run_check_tool({"url": url, "paymentRequired": payment_required}, checker=_default_checker)


def find_x402_service(query: str, networks: Optional[list[str]] = None, max_price_usd: Optional[str] = None, limit: int = LIMIT_DEFAULT) -> dict:
    """Search Agora402's catalog of x402 services (APIs that charge per call).

    Results are ordered by quality, from reviews of purchases verified on-chain, and carry the measured
    price, networks and uptime. Read-only and free. Check each 402 with check_x402_payment before paying it.

    Args:
        query: What the service should do, in plain words (English or Spanish).
        networks: Only services payable on these CAIP-2 networks, e.g. ["eip155:8453"] for Base.
        max_price_usd: Maximum price per call in US dollars, as a decimal string ("0.01").
        limit: How many results, 1 to 50.
    """
    i: dict = {"query": query, "limit": limit}
    if networks is not None:
        i["networks"] = networks
    if max_price_usd is not None:
        i["maxPriceUsd"] = max_price_usd
    return run_find_tool(i)

