# Agora402 from plain Python

Standard library only, Python 3.10+. It never pays, signs or holds a key.

```sh
X402_URL=https://<an x402 endpoint> python3 agent.py      # check the 402 that URL answers
QUERY="weather forecast" python3 agent.py                 # search Agora402's catalog
```

| Variable | |
|---|---|
| `X402_URL` | the URL your agent is about to pay |
| `X402_PAYMENT_REQUIRED` | the 402 you already have (the `PAYMENT-REQUIRED` header or the JSON body); without it, one unpaid GET reads it |
| `QUERY` | what to search for when there is no `X402_URL` |
| `AGORA402_URL` | another server (default `https://agora402.com`) |

When checking, the exit code is `0` for `yes`, `1` for `no` and `2` for `review`, so a shell script can gate a payment on it.

`check_x402_payment` and `find_x402_service` have docstrings and type hints: wrap them as tools in LangChain (`@tool`), CrewAI, the OpenAI Agents SDK (`function_tool`) or any framework that turns a function into a tool.

Tested by running the script against a local Agora402 with recorded data. More: [examples](../).
