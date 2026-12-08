# @agora402/langchain

Agora402 is agora402.com; its packages are published under the `@agora402` scope. The unscoped npm package `agora402` is a different project.

**Check before you pay, from LangChain JS.** Two tools for your agent: `check_x402_payment` asks [Agora402](https://agora402.com) whether to pay an x402 `402` (it compares the price and payTo with what it measured for that endpoint, sealed in Bitcoin) and `find_x402_service` searches its catalog of measured x402 services. Built on [`@agora402/check`](https://www.npmjs.com/package/@agora402/check).

```sh
npm install @agora402/langchain @langchain/core
```

Requires `@langchain/core` 1.x and Node 20+. ESM and CommonJS.

```ts
import { agora402Tools } from '@agora402/langchain'
const tools = [...agora402Tools(), ...yourTools]
const llm = model.bindTools(tools) // or createAgent({ model, tools }) / a LangGraph agent
```

Each tool answers `content_and_artifact`: the model reads the JSON, your code gets the object in the `ToolMessage`'s `artifact`. Single tools: `checkX402PaymentTool(options)`, `findX402ServiceTool(options)`.

## What the tools return

- **`check_x402_payment`** `{ url, paymentRequired }`: `paymentRequired` is the 402 exactly as received (the `PAYMENT-REQUIRED` header value, or the v1 JSON body). Returns:

  ```json
  { "decision": "review", "advice": "Do not pay automatically: tell the user what changed and pay only if they confirm.", "reasons": [{ "code": "price_increased", "decision": "review", "message": "…" }], "url": "https://…", "mode": "online" }
  ```

  `no`: do not pay (the payTo is not the measured one, it is sanctioned, or the service is suspended). `review`: do not pay automatically (price went up, payTo changed recently, unknown endpoint, or no answer). `yes`: nothing Agora402 measured says otherwise; not a guarantee.
- **`find_x402_service`** `{ query, networks?, maxPriceUsd?, limit? }`: searches Agora402's catalog of measured x402 services. Returns `{ ok: true, total, results: [{ serviceId, name, description, minPriceUsd, networks, quality, reputation, successRate30d, latencyMsP50, details, … }] }`, or `{ ok: false, error, message }`. Read-only and free.

Tool names are in English; Agora402's MCP server calls the same check `should_i_pay`.

## Offline mode

```ts
agora402Tools({ mode: 'offline' })
```

By default each check is one `POST https://agora402.com/v1/conviene-pagar` (Agora402 sees the URL and the 402). With `mode: 'offline'` the tools download Agora402's signed list once a day, verify its Ed25519 signature against the pinned key and check locally: Agora402 then sees nothing about your purchases (it misses the live signals: recent payTo changes and sanctions). Other options, all from [`@agora402/check`](https://www.npmjs.com/package/@agora402/check): `timeoutMs`, `baseUrl`, `fetch` (the one used to talk to Agora402, never the paying one).

## Rules

It only reads the 402 and answers: it never pays, signs or touches a wallet or key. Without an answer it never says `yes`: no network, a timeout or a bad list all give `review`.

## Links

- All integrations, and which packages are published: [agora402.com/integrations](https://agora402.com/integrations)
- Source: [github.com/luisbanasco-hub/agora402-verify](https://github.com/luisbanasco-hub/agora402-verify/tree/main/packages/langchain) · Changes: [CHANGELOG.md](CHANGELOG.md)

MIT · [agora402.com](https://agora402.com)
