"""Agora402 from plain Python: ask "should I pay this x402 402?" before paying.

Standard library only (Python 3.10+). It never pays, signs or holds a key: it reads a 402 and asks.

    X402_URL=https://<an x402 endpoint> python3 agent.py      # check the 402 that URL answers
    QUERY="weather forecast" python3 agent.py                 # search Agora402's catalog

Environment:
    AGORA402_URL           Agora402 server (default https://agora402.com)
    X402_URL               the URL your agent is about to pay
    X402_PAYMENT_REQUIRED  the 402 you already have (PAYMENT-REQUIRED header or JSON body);
                           without it, one unpaid GET to X402_URL reads it
    QUERY                  what to search for when there is no X402_URL

Exit code when checking: 0 for `yes`, 1 for `no`, 2 for `review`, so a shell script can gate on it.
The two functions below have docstrings and type hints, ready for frameworks that turn a function into a tool.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

CLIENT = {"agora402-cliente": "agora402-examples/python"}  # names the software, never a user
ADVICE = {
    "yes": "Nothing Agora402 measured says otherwise; you may pay. It is not a guarantee.",
    "review": "Do not pay automatically: tell the user what changed and pay only if they confirm.",
    "no": "Do not pay this 402.",
}


def _agora402() -> str:
    return os.environ.get("AGORA402_URL", "https://agora402.com").rstrip("/")


def check_x402_payment(url: str, payment_required: str) -> dict:
    """Before paying an x402 402, ask Agora402 whether to pay it.

    url: the URL that answered 402. payment_required: the 402 as received (the PAYMENT-REQUIRED
    header value, or the JSON body). Returns decision `no` (do not pay), `review` (do not pay
    automatically) or `yes` (nothing measured says otherwise; not a guarantee), with the reasons.
    Any failure is `review`, never `yes`.
    """
    body = json.dumps({"url": url, "payment_required": payment_required}).encode()
    req = urllib.request.Request(f"{_agora402()}/v1/should-i-pay", data=body, method="POST", headers={"content-type": "application/json", **CLIENT})
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            answer = json.load(res)
        if not isinstance(answer.get("reasons"), list):
            raise ValueError("not a should-i-pay answer")
    except (urllib.error.URLError, ValueError, OSError) as e:
        reason = e.read().decode(errors="replace")[:200] if isinstance(e, urllib.error.HTTPError) else str(e)
        return {"decision": "review", "advice": ADVICE["review"], "reasons": [{"code": "agora402_unreachable", "decision": "review", "text": reason}]}
    reasons = [{"code": m.get("reason"), "decision": m.get("verdict"), "text": m.get("text", "")} for m in answer["reasons"]]
    if answer.get("verdict") == "no" or any(r["decision"] == "no" for r in reasons):
        decision = "no"
    elif answer.get("verdict") == "yes" and not reasons:
        decision = "yes"
    else:
        decision = "review"
    return {"decision": decision, "advice": ADVICE[decision], "reasons": reasons}


def find_x402_service(query: str, max_price_usd: str | None = None, limit: int = 5) -> dict:
    """Search Agora402's catalog of x402 services (APIs that charge per call). Read-only and free."""
    params = {"query": query, "limit": str(limit), "sponsored": "false"}
    if max_price_usd:
        params["max_price_usd"] = max_price_usd
    req = urllib.request.Request(f"{_agora402()}/v1/services?{urllib.parse.urlencode(params)}", headers=CLIENT)
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            answer = json.load(res)
    except (urllib.error.URLError, ValueError, OSError) as e:
        return {"ok": False, "message": f"Agora402 could not be reached: {e}"}
    results = [
        {
            "serviceId": r["service_id"],
            "name": r.get("name"),
            "minPriceUsd": r.get("min_price_usd"),
            "networks": r.get("networks", []),
            "seller": (r.get("seller") or {}).get("domain"),
            "details": f"{_agora402()}/v1/services/{urllib.parse.quote(r['service_id'], safe='')}",
        }
        for r in answer.get("results", [])
    ]
    return {"ok": True, "results": results}


def read_402(url: str) -> str | None:
    """One unpaid GET to read the 402 (x402 servers answer it without charging). Never sends a payment."""
    try:
        with urllib.request.urlopen(url, timeout=10):
            return None  # not a 402: nothing to pay
    except urllib.error.HTTPError as e:
        if e.code != 402:
            return None
        return e.headers.get("payment-required") or e.read().decode()


def main() -> int:
    url = os.environ.get("X402_URL")
    if not url:
        print(json.dumps(find_x402_service(os.environ.get("QUERY", "weather forecast"), max_price_usd="0.01"), indent=2))
        return 0
    try:
        payment_required = os.environ.get("X402_PAYMENT_REQUIRED") or read_402(url)
    except (urllib.error.URLError, OSError) as e:
        print(f"could not read the 402 from {url}: {e}", file=sys.stderr)
        return 2  # no answer is `review`, never `yes` (and never confused with `no`)
    if payment_required is None:
        print(f"{url} did not answer 402: nothing to pay.")
        return 0
    result = check_x402_payment(url, payment_required)
    print(json.dumps(result, indent=2))
    return {"yes": 0, "no": 1}.get(result["decision"], 2)


if __name__ == "__main__":
    sys.exit(main())
