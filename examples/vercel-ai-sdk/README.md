# Agora402 + Vercel AI SDK

A `generateText` agent with two tools: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). It never pays, signs or holds a wallet.

```sh
npm install ai @ai-sdk/openai zod
export OPENAI_API_KEY=...            # your model provider's key
export OPENAI_MODEL=...              # any tool-calling model your account can use
X402_URL=https://<an x402 endpoint> node agent.ts     # Node 22.18+, or: npx tsx agent.ts
```

Without `X402_URL` the agent searches the catalog. `PROMPT` replaces the prompt; `AGORA402_URL` changes the server.

To use it in your own agent, copy `agora402Tools` and spread it into `tools`. Another provider: replace `openai(...)` with any AI SDK model.

Tested with `ai` 7.1.1 and `@ai-sdk/openai` 4.0.130, against a local Agora402 with recorded data. More: [examples](../), [agora402.com/integrations](https://agora402.com/integrations).
