# Agora402 examples

Minimal agents that ask [Agora402](https://agora402.com) **"should I pay this x402 402?"** before paying, and search its catalog of measured x402 services. One file each: copy it, set two or three environment variables, run it.

| Example | Run |
|---|---|
| [Vercel AI SDK](vercel-ai-sdk/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… node agent.ts` |
| [LangChain JS](langchain/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… node agent.ts` |
| [OpenAI Agents SDK (JS)](openai-agents/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… node agent.ts` |
| [OpenAI Agents SDK (Python)](openai-agents-python/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… python agent.py` |
| [LangChain and LangGraph (Python)](langchain-python/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… python agent.py` |
| [Pydantic AI](pydantic-ai/) | `OPENAI_API_KEY=… OPENAI_MODEL=… X402_URL=https://… python agent.py` |
| [Coinbase AgentKit](agentkit/) | `X402_URL=https://… node agent.ts` (no wallet, no key) |
| [Python](python/) (standard library only) | `X402_URL=https://… python3 agent.py` |
| [MCP](mcp/) (any client, no SDK) | `X402_URL=https://… node client.mjs` |

`node agent.ts` needs Node 22.18+ (it runs TypeScript directly); on older Node use `npx tsx agent.ts`. The Python framework examples say what to `pip install` in their first lines.

Other Python frameworks (CrewAI, LlamaIndex, Google ADK…): pass the functions of [`python/agent.py`](python/agent.py) as tools, or connect the framework's MCP client to `https://agora402.com/mcp` (tools `should_i_pay` and `search_services`).

## What they do, and what they don't

- With `X402_URL`, they make **one unpaid request** to that URL to read its 402 (x402 servers answer it without charging), then ask Agora402. Without it, they search the catalog.
- Agora402 answers `no` (do not pay: the payTo is not the one measured, it is sanctioned, or the service is suspended), `review` (do not pay automatically: the price went up, the endpoint is unknown, or there was no answer) or `yes` (nothing measured says otherwise; **not a guarantee**). Any failure is `review`, never `yes`.
- **None of them pays, signs, or holds a wallet or private key.** The only key is your model provider's, read from the environment.
- They call Agora402's public HTTP API (`POST /v1/should-i-pay`, `GET /v1/services`; the Spanish paths still answer as aliases) or its MCP server (`/mcp`) directly, so they need no Agora402 package. Agora402 sees the URL and the 402 you ask about, and a header naming the example (`agora402-cliente: agora402-examples/<name>`), never a user or wallet. To check without telling Agora402 anything, use the signed list offline with [`@agora402/check`](../packages/check/) (`mode: 'offline'`). Packages per framework: [agora402.com/integrations](https://agora402.com/integrations).
- `AGORA402_URL` points them at another server (default `https://agora402.com`).

## Tests

Each example is tested in Agora402's main repository against a local Agora402 with recorded data, with network access blocked and no model key; the files here are the same code.
