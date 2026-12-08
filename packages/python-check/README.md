# agora402-check

Agora402 is agora402.com; its packages are published under the `@agora402` scope. The unscoped npm package `agora402` is a different project.

**Check before you pay, from Python.** Agora402 compares each x402 `402` against the measured price and payee, sealed in Bitcoin, so your agent doesn't pay a hijacked or changed endpoint. This is the Python port of [`@agora402/check`](https://www.npmjs.com/package/@agora402/check): same decisions, checked on the same recorded test vectors.

```sh
pip install agora402-check
```

**Not on PyPI yet.** Until it is, install it from the public repo (status: [agora402.com/integrations](https://agora402.com/integrations)):

```sh
pip install "git+https://github.com/luisbanasco-hub/agora402-verify.git#subdirectory=packages/python-check"
```

Pure Python 3.10+, standard library only. If [`httpx`](https://www.python-httpx.org) is installed it is used for HTTP (`pip install "agora402-check[httpx]"`); if [`cryptography`](https://cryptography.io) is installed it verifies the list signature, otherwise a pure-Python Ed25519 verifier (RFC 8032) does.

## Quick start

```python
from agora402_check import check_before_paying
result = check_before_paying(url, payment_required)  # the 402 as received
if result.decision != "yes": raise RuntimeError(f"not paying: {[r.code for r in result.reasons]}")
```

`result.decision` is `"no"`, `"review"` or `"yes"`; `result.reasons` say why (each with `code`, `decision`, `message`). Other frameworks: [agora402.com/integrations](https://agora402.com/integrations).

## Why

An x402 client pays whatever `payTo` the 402 says. If an endpoint is hijacked, or its owner quietly changes the price or the payee, the client signs anyway. [Agora402](https://agora402.com) probes x402 endpoints without paying, records what each one asks for (price, asset, network, payTo) in a hash-chained log anchored in Bitcoin, and answers one question before you pay: **should I pay this?**

- `no`: the payTo is not the one measured for this endpoint, it is sanctioned, or the service is suspended. Do not pay.
- `review`: the price went up, the payTo changed recently, the endpoint is unknown, or there was no answer. Do not pay automatically.
- `yes`: nothing measured says otherwise. It is not a guarantee.

**It never touches money or keys.** It only reads the 402 and answers. **Without an answer it never says `yes`**: no network, a timeout, a bad signature or an expired list all give `review`.

## Where it goes

`payment_required` is the 402 JSON (v1 or v2, dict or text) or the `PAYMENT-REQUIRED` header value. Call it after your x402 client gets the 402 and before it signs. With `requests` or `httpx`, that is the moment you read `response.status_code == 402`.

## Online or offline

| | `mode="online"` (default) | `mode="offline"` |
|---|---|---|
| How | `POST https://agora402.com/v1/conviene-pagar` for each 402 | Downloads the signed list (`/v1/lista-firmada`) once a day and checks locally |
| Agora402 sees | the URL and the 402 | nothing about your purchases |
| Extra signals | recent payTo changes, live sanctions | — |

```python
from agora402_check import create_checker

checker = create_checker(mode="offline")  # keep it: the list is downloaded at most once a day
result = checker.check(url, payment_required)
```

The list is signed with Agora402's Ed25519 key, published at [/.well-known/agora402/llave.json](https://agora402.com/.well-known/agora402/llave.json) (`did:web:agora402.com#llave-1`). The package pins that key; it checks the signature, the 24-hour validity, and that the rows give the signed Merkle root (RFC 9162) before trusting a single row.

## As a tool for your agent framework

Two plain, typed functions with docstrings, ready to be wrapped by frameworks that turn a function into a tool. The package depends on none of them.

- `check_x402_payment(url, payment_required) -> dict`: `{"decision", "advice", "reasons", "url", "mode"}`, the same shape as the JavaScript tools.
- `find_x402_service(query, networks=None, max_price_usd=None, limit=5) -> dict`: searches Agora402's catalog (read-only, free).

Examples (not tested integrations; adapt to your framework's version):

```python
# LangChain
from langchain_core.tools import tool
from agora402_check import check_x402_payment, find_x402_service
tools = [tool(check_x402_payment), tool(find_x402_service)]

# OpenAI Agents SDK
from agents import function_tool
tools = [function_tool(check_x402_payment), function_tool(find_x402_service)]
```

`CHECK_TOOL` and `FIND_TOOL` hold the same name, description and JSON Schema as the JavaScript adapters, and `run_check_tool(input)` / `run_find_tool(input)` take that input as a dict, for frameworks that register tools from a schema.

## Options

| option | default | |
|---|---|---|
| `mode` | `"online"` | `"online"` or `"offline"` |
| `timeout` | `5.0` | seconds per request to Agora402 |
| `transport` | httpx or urllib | `(method, url, headers, body, timeout) -> (status, body_bytes)`; how to talk to Agora402 (never the paying client) |
| `keys` | Agora402's published key | keys accepted for the list signature |
| `list` | — | offline: a list you already downloaded |
| `base_url` | `https://agora402.com` | |

Each result is a `Check(decision, reasons, mode, url, details)`; `reasons` carry `code`, `decision`, `message`. Codes: `payee_changed`, `payee_sanctioned`, `service_suspended` (no); `price_increased`, `payee_changed_recently`, `unknown_endpoint`, `no_payable_options`, `no_reference`, `unusual_option`, `service_inactive`, `list_expired`, `list_unavailable`, `agora402_unreachable`, `request_rejected`, `other` (review, unless Agora402 marks it `no`).

## Limits

- `yes` means "nothing measured says otherwise", not "safe".
- Endpoints Agora402 never measured are `review` (`unknown_endpoint`).
- Offline mode does not check the Bitcoin anchoring of the list's root; [agora402-verify](https://github.com/luisbanasco-hub/agora402-verify) has the full verifier.
- Agora402 holds no money: every payment goes straight from your agent to the seller.

## Links

- All integrations, and which packages are published: [agora402.com/integrations](https://agora402.com/integrations)
- Source: [github.com/luisbanasco-hub/agora402-verify](https://github.com/luisbanasco-hub/agora402-verify/tree/main/packages/python-check) · Changes: [CHANGELOG.md](CHANGELOG.md)

MIT · [agora402.com](https://agora402.com)
