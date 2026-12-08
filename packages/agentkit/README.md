# @agora402/agentkit

Agora402 is agora402.com; its packages are published under the `@agora402` scope. The unscoped npm package `agora402` is a different project.

**Check before you pay, from Coinbase AgentKit.** An action provider that asks [Agora402](https://agora402.com) about every x402 `402` before your agent pays it (it compares the price and payTo with what it measured for that endpoint, sealed in Bitcoin) and blocks a hijacked or changed payTo. It also gives the agent `check_x402_payment` and `find_x402_service`. Built on [`@agora402/check`](https://www.npmjs.com/package/@agora402/check).

```sh
npm install @agora402/agentkit @coinbase/agentkit
```

Requires `@coinbase/agentkit` 0.10 and Node 20+. ESM and CommonJS.

```ts
import { AgentKit, x402ActionProvider } from '@coinbase/agentkit'
import { agora402ActionProvider } from '@agora402/agentkit'
const agentkit = await AgentKit.from({ walletProvider, actionProviders: [agora402ActionProvider({ x402: x402ActionProvider() })] })
```

Use it **in place of** `x402ActionProvider()`: its paying actions (`retry_http_request_with_x402`, `make_http_request_with_x402`) run only after the check. On `no` the action returns `payment_blocked_by_agora402` and nothing is paid; on `review` it runs and the result carries the warning (pass `blockOnReview: true` to block it too). `onCheck(check, action)` sees every decision.

## How the guard works

Before a paying x402 action runs, the provider repeats the agent's request without payment (x402 servers answer it with the 402, free), checks that 402 and, on `no`, does not call the action. The wallet is passed through to AgentKit's x402 provider untouched. Limit: AgentKit's provider reads the 402 again when it pays; a server that answers two consecutive requests differently is not covered. For that, put `withPaymentCheck` from `@agora402/check` under your own x402 fetch. `probeFetch` sets the fetch used for that unpaid read.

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
agora402ActionProvider({ x402: x402ActionProvider(), mode: 'offline' })
```

By default each check is one `POST https://agora402.com/v1/conviene-pagar` (Agora402 sees the URL and the 402). With `mode: 'offline'` the tools download Agora402's signed list once a day, verify its Ed25519 signature against the pinned key and check locally: Agora402 then sees nothing about your purchases (it misses the live signals: recent payTo changes and sanctions). Other options, all from [`@agora402/check`](https://www.npmjs.com/package/@agora402/check): `timeoutMs`, `baseUrl`, `fetch` (the one used to talk to Agora402, never the paying one).

## Rules

It only reads the 402 and answers: it never pays, signs or touches a wallet or key. Without an answer it never says `yes`: no network, a timeout or a bad list all give `review`.

## Links

- All integrations, and which packages are published: [agora402.com/integrations](https://agora402.com/integrations)
- Source: [github.com/luisbanasco-hub/agora402-verify](https://github.com/luisbanasco-hub/agora402-verify/tree/main/packages/agentkit) · Changes: [CHANGELOG.md](CHANGELOG.md)

MIT · [agora402.com](https://agora402.com)
