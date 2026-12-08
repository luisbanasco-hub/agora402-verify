# Agora402 + LangChain (Python) and LangGraph

A LangChain agent (`langchain.agents.create_agent`, which runs on LangGraph) with two tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
pip install langchain langchain-openai          # Python 3.11+
export OPENAI_API_KEY=...                       # your OpenAI key
export OPENAI_MODEL=...                         # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> python agent.py
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

To use it in your own agent, add `AGORA402_TOOLS` to its tools: they are ordinary `@tool` functions, so they also go in any LangGraph agent or in `model.bind_tools(AGORA402_TOOLS)`. The tools call Agora402's public HTTP API with the standard library; no Agora402 package is needed.

Tested with `langchain` 1.5.2 (`langchain-core` 1.9.2), inside a real `create_agent` with a scripted chat model, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
