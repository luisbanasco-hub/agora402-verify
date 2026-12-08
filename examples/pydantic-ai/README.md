# Agora402 + Pydantic AI

A Pydantic AI `Agent` with two tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
pip install "pydantic-ai-slim[openai]"          # Python 3.11+
export OPENAI_API_KEY=...                       # your OpenAI key
export OPENAI_MODEL=...                         # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> python agent.py
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

To use it in your own agent, pass `AGORA402_TOOLS` in its `tools`: they are plain typed functions with docstrings, which Pydantic AI turns into tool schemas. They call Agora402's public HTTP API with the standard library; no Agora402 package is needed.

Tested with `pydantic-ai-slim` 2.79.0, inside a real `Agent.run_sync` with a scripted `FunctionModel`, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
