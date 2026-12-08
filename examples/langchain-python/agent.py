"""Agora402 + LangChain (Python): an agent that asks Agora402 "should I pay this x402 402?" before paying.

It never pays, signs or holds a key: it reads a 402 and asks. Python 3.11+:

    pip install langchain langchain-openai
    OPENAI_API_KEY=... OPENAI_MODEL=<a tool-calling model> X402_URL=https://<an x402 endpoint> python agent.py

Without X402_URL the agent only searches Agora402's catalog. AGORA402_URL changes the server
(default https://agora402.com). PROMPT replaces the prompt. The agent is a LangGraph graph
(`langchain.agents.create_agent`); the two tools also work in any LangGraph agent or with
`model.bind_tools(AGORA402_TOOLS)`.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

from langchain.agents import create_agent
from langchain.tools import tool

CLIENT = {"agora402-cliente": "agora402-examples/langchain-python"}  # names the software, never a user
ADVICE = {
    "yes": "Nothing Agora402 measured says otherwise; you may pay. It is not a guarantee.",
    "review": "Do not pay automatically: tell the user what changed and pay only if they confirm.",
    "no": "Do not pay this 402.",
}


def _agora402() -> str:
    return os.environ.get("AGORA402_URL", "https://agora402.com").rstrip("/")


def check_payment(url: str, payment_required: str) -> dict:
    """POST /v1/should-i-pay. Any failure is `review`, never `yes`."""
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


def find_service(query: str, max_price_usd: str | None = None) -> dict:
    """GET /v1/services: Agora402's catalog of measured x402 services. Read-only and free."""
    params = {"query": query, "limit": "5", "sponsored": "false", **({"max_price_usd": max_price_usd} if max_price_usd else {})}
    req = urllib.request.Request(f"{_agora402()}/v1/services?{urllib.parse.urlencode(params)}", headers=CLIENT)
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            answer = json.load(res)
    except (urllib.error.URLError, ValueError, OSError) as e:
        return {"ok": False, "message": f"Agora402 could not be reached: {e}"}
    return {
        "ok": True,
        "results": [
            {
                "serviceId": r["service_id"],
                "name": r.get("name"),
                "minPriceUsd": r.get("min_price_usd"),
                "networks": r.get("networks", []),
                "seller": (r.get("seller") or {}).get("domain"),
                "details": f"{_agora402()}/v1/services/{urllib.parse.quote(r['service_id'], safe='')}",
            }
            for r in answer.get("results", [])
        ],
    }


@tool(parse_docstring=True)
def check_x402_payment(url: str, payment_required: str) -> dict:
    """Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it.

    It compares the 402 with the price and payTo it measured for that endpoint. Answers decision `no`
    (do not pay), `review` (do not pay automatically) or `yes` (nothing measured says otherwise; not a
    guarantee). It never pays.

    Args:
        url: The URL that answered 402, exactly as called (https).
        payment_required: The 402 as received: the PAYMENT-REQUIRED header value (x402 v2) or the JSON body (x402 v1).
    """
    return check_payment(url, payment_required)


@tool(parse_docstring=True)
def find_x402_service(query: str, max_price_usd: str | None = None) -> dict:
    """Search Agora402's catalog of x402 services (APIs that charge per call), with the measured price and networks. Read-only and free.

    Args:
        query: What the service should do, in plain words.
        max_price_usd: Maximum price per call in US dollars, e.g. "0.01".
    """
    return find_service(query, max_price_usd)


AGORA402_TOOLS = [check_x402_payment, find_x402_service]
SYSTEM = "You help an agent decide whether to pay x402 endpoints. Never pay. Before recommending a payment, always call check_x402_payment and follow its advice."


def read_402(url: str) -> str | None:
    """One unpaid GET to read the 402 (x402 servers answer it without charging). Never sends a payment."""
    try:
        with urllib.request.urlopen(url, timeout=10):
            return None  # not a 402: nothing to pay
    except urllib.error.HTTPError as e:
        if e.code != 402:
            return None
        return e.headers.get("payment-required") or e.read().decode()


def prompt_from_env(env: dict | None = None) -> str:
    env = os.environ if env is None else env
    if env.get("PROMPT"):
        return env["PROMPT"]
    if not env.get("X402_URL"):
        return "Find an x402 service for weather forecasts that costs less than $0.01 per call, and tell me what Agora402 measured."
    pr = read_402(env["X402_URL"])
    if pr is None:
        return f"I called {env['X402_URL']} and it did not answer 402, so there is nothing to pay. Say so."
    return f"I called {env['X402_URL']} and got this 402:\n{pr}\nShould I pay it? Check it with Agora402 first and explain the answer."


def build_agent(model):
    """`model`: "openai:<name>" (or any provider string LangChain knows) or any chat model with tool calling."""
    return create_agent(model, tools=AGORA402_TOOLS, system_prompt=SYSTEM)


def main() -> int:
    if not os.environ.get("OPENAI_API_KEY") or not os.environ.get("OPENAI_MODEL"):
        print("Set OPENAI_API_KEY and OPENAI_MODEL (any tool-calling model your account can use).", file=sys.stderr)
        return 1
    agent = build_agent(f"openai:{os.environ['OPENAI_MODEL']}")
    result = agent.invoke({"messages": [{"role": "user", "content": prompt_from_env()}]})
    print(result["messages"][-1].content)
    return 0


if __name__ == "__main__":
    sys.exit(main())
