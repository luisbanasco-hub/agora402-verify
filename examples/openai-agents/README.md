# Agora402 + OpenAI Agents SDK

An `Agent` with two function tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
npm install @openai/agents zod
export OPENAI_API_KEY=...            # your OpenAI key
export OPENAI_MODEL=...              # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> node agent.ts     # Node 22.18+, or: npx tsx agent.ts
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

To use it in your own agent, add `agora402Tools` to its `tools`. The SDK's tracing is on by default and sends traces to OpenAI; turn it off with `setTracingDisabled(true)` if you don't want that.

Tested with `@openai/agents` 0.23.1, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
