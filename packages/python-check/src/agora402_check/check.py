"""«Should I pay?» Two ways to ask, both read-only (port of packages/check/src/check.ts):

- online: POST the URL and the 402 to Agora402 (``/v1/conviene-pagar``). Richest answer (recent payTo
  changes, live sanctions), but Agora402 sees what you buy.
- offline: download the signed list once a day, verify it, and compare each 402 locally. Nothing about the
  purchase leaves the process.

Hard rules: this never touches money or keys (it only reads the 402 and answers), and without an answer it
never says ``yes``: no network, timeout, bad signature or expired list → ``review``.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Literal, Optional
from urllib.parse import urlsplit

from .list import AGORA402_PUBLIC_KEY, ListFailure, VerifiedList, verify_list
from .payment_required import MAX_PAYMENT_REQUIRED, compare_amounts, js_trim, read_payment_required, same_address
from .reasons import AGORA402_CODES, REASONS, Decision, Reason, decide, reason, sort_reasons

DEFAULT_BASE_URL = "https://agora402.com"
CHECK_PATH = "/v1/conviene-pagar"
LIST_PATH = "/v1/lista-firmada"
#: The list is re-downloaded at most once a day (sooner only if it expires).
LIST_REFRESH_S = 24 * 60 * 60
#: After a failed download, wait this long before trying again.
LIST_RETRY_S = 60
DEFAULT_TIMEOUT_S = 5.0
_MAX_URL = 2048

#: ``(method, url, headers, body, timeout_seconds) -> (status, body_bytes)``; raises on network failure.
Transport = Callable[[str, str, dict, Optional[bytes], float], "tuple[int, bytes]"]
Mode = Literal["online", "offline"]


@dataclass
class Check:
    decision: Decision
    reasons: list[Reason]
    mode: Mode
    url: str
    #: Online: Agora402's full answer (``conviene-pagar/v1``). Offline: the list row compared against, or ``None``.
    details: Any = None

    def to_dict(self) -> dict:
        return {"decision": self.decision, "reasons": [r.to_dict() for r in self.reasons], "mode": self.mode, "url": self.url, "details": self.details}


# --- transports ------------------------------------------------------------------------------------


def _urllib_transport(method: str, url: str, headers: dict, body: Optional[bytes], timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 - https URLs built by this package
            return res.status, res.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def _httpx_transport(method: str, url: str, headers: dict, body: Optional[bytes], timeout: float) -> tuple[int, bytes]:
    import httpx

    r = httpx.request(method, url, headers=headers, content=body, timeout=timeout)
    return r.status_code, r.content


def default_transport() -> Transport:
    """httpx if installed, urllib otherwise."""
    try:
        import httpx  # noqa: F401

        return _httpx_transport
    except ImportError:
        return _urllib_transport


# --- URLs --------------------------------------------------------------------------------------------


def url_key(u: str, with_query: bool) -> Optional[str]:
    """URL as Agora402 compares it: https, lowercase host, no fragment, no trailing slash; with or without the query."""
    if not isinstance(u, str):
        return None
    u = u.strip("\t\n\r\x0c ").replace("\t", "").replace("\n", "").replace("\r", "")
    try:
        x = urlsplit(u)
        port = x.port
    except ValueError:
        return None
    if x.scheme.lower() != "https" or x.username is not None or x.password is not None:
        return None
    host = (x.hostname or "").lower()
    if not host:
        return None
    netloc = host if port in (None, 443) else f"{host}:{port}"
    path = x.path or "/"
    if len(path) > 1:
        path = path.rstrip("/") or ""
    query = f"?{x.query}" if x.query else ""
    return f"https://{netloc}{path}{query if with_query else ''}"


def _row_of(rows: list, url: str) -> Optional[dict]:
    for with_query in (True, False):
        key = url_key(url, with_query)
        if key is None:
            return None
        for r in rows:
            if url_key(r["url"], with_query) == key:
                return r
    return None


def _done(mode: Mode, url: str, reasons: list[Reason], details: Any) -> Check:
    s = sort_reasons(reasons)
    return Check(decision=decide(s), reasons=s, mode=mode, url=url, details=details)


def _epoch(t: datetime) -> int:
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return int(t.timestamp() // 1)


def check_against_list(lst: VerifiedList, url: str, payment_required: Any, now: datetime) -> Check:
    """Compares a 402 with a verified list, offline. Never more permissive than Agora402's own hook."""
    if _epoch(now) > lst.content["validUntil"]:
        return _done("offline", url, [reason("list_expired")], None)
    reasons: list[Reason] = []
    read = read_payment_required(payment_required)
    options = read[1] if read else []
    if not options:
        reasons.append(reason("no_payable_options"))
    row = _row_of(list(lst.rows), url)
    if row is None:
        reasons.append(reason("unknown_endpoint"))
    elif row["estado"] == "suspendida":
        reasons.append(reason("service_suspended"))
    elif row["estado"] != "activa":
        reasons.append(reason("service_inactive"))
    for o in options:
        if row is None:
            break
        if not o.standard:
            reasons.append(reason("unusual_option"))
        on_network = [m for m in row["opciones"] if m["red"] == o.network]
        if not on_network:
            reasons.append(reason("no_reference"))
            continue
        if any(m.get("sancionado") and same_address(o.network, m["pay_to"], o.pay_to) for m in on_network):
            reasons.append(reason("payee_sanctioned"))
        payee = [m for m in on_network if same_address(o.network, m["pay_to"], o.pay_to)]
        if not payee:
            reasons.append(reason("payee_changed"))
        elif (
            o.network.startswith("eip155:")
            and any("a" <= c <= "f" for c in o.pay_to)
            and any("A" <= c <= "F" for c in o.pay_to)
            and not any(m["pay_to"] == o.pay_to for m in payee)
        ):
            # A mixed-case EVM address is a checksum claim: it has to be the measured one byte for byte.
            reasons.append(reason("unusual_option"))
        same_asset = [m for m in on_network if same_address(o.network, m["activo"], o.asset)]
        if not same_asset:
            reasons.append(reason("no_reference"))
            continue
        cmp = [compare_amounts(o.amount, m["monto"]) for m in same_asset]
        if any(c is None for c in cmp):
            reasons.append(reason("no_reference"))
        elif 0 not in cmp and any(c > 0 for c in cmp):  # type: ignore[operator]
            reasons.append(reason("price_increased"))
    return _done("offline", url, reasons, row)


def _from_agora402(x: Any) -> Optional[str]:
    return "no" if x == "no" else "review" if x == "revisar" else None


def read_agora402_answer(url: str, body: Any) -> Check:
    """Reads a ``conviene-pagar/v1`` answer. Anything unexpected is ``review``, never ``yes``."""

    def unreachable(message: Optional[str] = None) -> Check:
        return _done("online", url, [reason("agora402_unreachable", message=message)], body)

    if not isinstance(body, dict) or not isinstance(body.get("motivos"), list):
        return unreachable("Agora402 answered something that is not a conviene-pagar/v1.")
    verdict = body.get("conviene")
    if verdict not in ("si", "revisar", "no"):
        return unreachable("Agora402 answered without a verdict.")
    reasons: list[Reason] = []
    for m in body["motivos"]:
        if not isinstance(m, dict) or not isinstance(m.get("motivo"), str):
            continue
        code = AGORA402_CODES.get(m["motivo"])
        decision = _from_agora402(m.get("conviene")) or "review"
        if code:
            reasons.append(reason(code, agora402_code=m["motivo"], decision="no" if decision == "no" else REASONS[code]["decision"]))
        else:
            reasons.append(reason("other", agora402_code=m["motivo"], decision=decision, message=m["texto"] if isinstance(m.get("texto"), str) else None))
    # The verdict and the reasons have to agree; if they don't, the stricter one wins.
    if verdict != "si" and not any(r.decision == _from_agora402(verdict) for r in reasons):
        reasons.append(reason("other", agora402_code="conviene", decision=_from_agora402(verdict)))
    return _done("online", url, reasons, body)


def _json_or_none(b: bytes) -> Any:
    try:
        return json.loads(b.decode("utf-8"), parse_constant=_reject_constant)
    except (ValueError, UnicodeDecodeError):
        return None


def _reject_constant(c: str) -> Any:
    raise ValueError(f"not JSON: {c}")


def _ask_agora402(url: str, payment_required: Any, base_url: str, timeout: float, transport: Transport) -> Check:
    if url_key(url, True) is None or len(url) > _MAX_URL:
        return _done("online", url, [reason("unknown_endpoint")], None)
    if isinstance(payment_required, str) and len(js_trim(payment_required)) > MAX_PAYMENT_REQUIRED:
        return _done("online", url, [reason("request_rejected")], None)
    pr = js_trim(payment_required) if isinstance(payment_required, str) else payment_required
    try:
        body = json.dumps({"url": url, "requerimiento_402": pr}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        status, raw = transport("POST", f"{base_url}{CHECK_PATH}", {"content-type": "application/json", "accept": "application/json"}, body, timeout)
    except Exception:
        return _done("online", url, [reason("agora402_unreachable")], None)
    parsed = _json_or_none(raw)
    if status == 400:
        return _done("online", url, [reason("request_rejected")], parsed)
    if not 200 <= status < 300:
        return _done("online", url, [reason("agora402_unreachable", message=f"Agora402 answered HTTP {status}.")], parsed)
    return read_agora402_answer(url, parsed)


class Checker:
    """Keeps the signed list between calls (offline) and the options. Thread-safe."""

    def __init__(
        self,
        *,
        mode: Mode = "online",
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT_S,
        keys: Optional[list[dict]] = None,
        list: Any = None,  # noqa: A002 - same name as the JS option
        now: Optional[Callable[[], datetime]] = None,
        transport: Optional[Transport] = None,
    ) -> None:
        self.mode: Mode = mode
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.keys = keys if keys is not None else [AGORA402_PUBLIC_KEY]
        self._given = list
        self._now = now or (lambda: datetime.now(timezone.utc))
        self._transport = transport or default_transport()
        self._cached: Optional[tuple[VerifiedList, float]] = None
        self._last_failure = float("-inf")
        self._lock = threading.Lock()

    def _usable(self, t: datetime) -> bool:
        return self._cached is not None and _epoch(t) <= self._cached[0].content["validUntil"]

    def list(self) -> Optional[VerifiedList]:  # noqa: A003
        """Offline: the verified list in use, downloading it if needed; ``None`` if there is none."""
        with self._lock:
            t = self._now()
            ts = t.timestamp() if t.tzinfo else t.replace(tzinfo=timezone.utc).timestamp()
            if self._given is not None:
                if self._cached is None:
                    r = verify_list(self._given, keys=self.keys, now=t)
                    if isinstance(r, VerifiedList):
                        self._cached = (r, ts)
                return self._cached[0] if self._cached else None
            fresh = self._cached is not None and self._usable(t) and ts - self._cached[1] < LIST_REFRESH_S
            if fresh or ts - self._last_failure < LIST_RETRY_S:
                return self._cached[0] if self._usable(t) else None  # type: ignore[index]
            try:
                status, raw = self._transport("GET", f"{self.base_url}{LIST_PATH}", {"accept": "application/json"}, None, self.timeout)
                if not 200 <= status < 300:
                    raise RuntimeError(f"HTTP {status}")
                r = verify_list(_json_or_none(raw), keys=self.keys, now=t)
                if isinstance(r, ListFailure):
                    raise RuntimeError(r.failure)
                self._cached = (r, ts)
            except Exception:
                self._last_failure = ts
            return self._cached[0] if self._usable(t) else None  # type: ignore[index]

    def check(self, url: str, payment_required: Any) -> Check:
        if self.mode == "online":
            return _ask_agora402(url, payment_required, self.base_url, self.timeout, self._transport)
        lst = self.list()
        if lst is None:
            return _done("offline", url, [reason("list_unavailable")], None)
        return check_against_list(lst, url, payment_required, self._now())


def create_checker(**options: Any) -> Checker:
    """A checker keeps the signed list between calls (offline). Same options as :func:`check_before_paying`."""
    return Checker(**options)


_shared: dict[str, Checker] = {}
_shared_lock = threading.Lock()


def check_before_paying(
    url: str,
    payment_required: Any,
    *,
    mode: Mode = "online",
    base_url: str = DEFAULT_BASE_URL,
    timeout: float = DEFAULT_TIMEOUT_S,
    keys: Optional[list[dict]] = None,
    list: Any = None,  # noqa: A002
    now: Optional[Callable[[], datetime]] = None,
    transport: Optional[Transport] = None,
) -> Check:
    """«Should I pay?» for one 402.

    ``payment_required`` is the 402 as you have it: the JSON object (v1 or v2), its text, or the
    PAYMENT-REQUIRED header value. Without options it asks Agora402 online. Checkers without a custom
    ``transport``, ``list`` or clock are reused, so the offline list is downloaded once a day.
    """
    opts = dict(mode=mode, base_url=base_url, timeout=timeout, keys=keys, list=list, now=now, transport=transport)
    if transport is not None or list is not None or now is not None:
        return Checker(**opts).check(url, payment_required)
    key = json.dumps([mode, base_url, timeout, keys], sort_keys=True)
    with _shared_lock:
        c = _shared.get(key)
        if c is None:
            c = _shared[key] = Checker(**opts)
    return c.check(url, payment_required)


__all__ = [
    "Check",
    "Checker",
    "Transport",
    "check_before_paying",
    "create_checker",
    "check_against_list",
    "read_agora402_answer",
    "url_key",
    "default_transport",
    "DEFAULT_BASE_URL",
    "CHECK_PATH",
    "LIST_PATH",
]
