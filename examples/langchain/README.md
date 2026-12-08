# Agora402 + LangChain JS

A `createAgent` agent with two tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
npm install langchain @langchain/core @langchain/openai zod
export OPENAI_API_KEY=...            # your model provider's key
export OPENAI_MODEL=...              # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> node agent.ts     # Node 22.18+, or: npx tsx agent.ts
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

The tools are plain LangChain tools: pass `agora402Tools` to any agent, or `model.bindTools(agora402Tools)`. Another provider: replace `ChatOpenAI` with any LangChain chat model that calls tools.

Tested with `langchain` 1.6.10 and `@langchain/core` 1.5.2, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
