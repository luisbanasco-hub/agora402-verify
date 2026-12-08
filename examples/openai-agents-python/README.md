# Agora402 + OpenAI Agents SDK (Python)

An `Agent` with two function tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
pip install openai-agents                       # Python 3.10+
export OPENAI_API_KEY=...                       # your OpenAI key
export OPENAI_MODEL=...                         # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> python agent.py
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

To use it in your own agent, add `AGORA402_TOOLS` to its `tools`. The tools call Agora402's public HTTP API with the standard library; no Agora402 package is needed. The SDK's tracing is on by default and sends traces to OpenAI; turn it off with `set_tracing_disabled(True)` if you don't want that.

Tested with `openai-agents` 0.26.2, inside a real `Runner.run_sync` with a scripted `Model`, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
