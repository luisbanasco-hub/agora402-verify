# @agora402/check

Agora402 is agora402.com; its packages are published under the `@agora402` scope. The unscoped npm package `agora402` is a different project.

**Check before you pay.** Agora402 compares each x402 `402` against the measured price and payee, sealed in Bitcoin, so your agent doesn't pay a hijacked or changed endpoint.

```sh
npm install @agora402/check
```

Node 20+, Deno, Bun, browsers and edge runtimes; ESM and CommonJS; zero runtime dependencies.

## Quick start

```ts
import { checkBeforePaying } from '@agora402/check'
const { decision, reasons } = await checkBeforePaying(url, paymentRequired) // the 402 as received
if (decision !== 'yes') throw new Error(`not paying: ${reasons.map((r) => r.code).join(', ')}`)
```

`decision` is `'no'`, `'review'` or `'yes'`; `reasons` say why (`[{ code, decision, message }]`). To check every 402 your x402 client sees, wrap its `fetch` instead (below). Other frameworks: [agora402.com/integrations](https://agora402.com/integrations).

## Why

An x402 client pays whatever `payTo` the 402 says. If an endpoint is hijacked, or its owner quietly changes the price or the payee, the client signs anyway. [Agora402](https://agora402.com) probes thousands of x402 endpoints without paying, records what each one asks for (price, asset, network, payTo) in a hash-chained log anchored in Bitcoin, and answers one question before you pay: **should I pay this?**

- `no`: the payTo is not the one measured for this endpoint, it is sanctioned, or the service is suspended. **Blocked by default.**
- `review`: the price went up, the payTo changed recently, the endpoint is unknown, or there was no answer. Passes by default (you can block it).
- `yes`: nothing measured says otherwise. It is not a guarantee.

**It never touches money or keys.** It only reads the 402 and answers. It sits under your x402 client, sees the 402 first, and throws `PaymentBlocked` before anything is signed. **Without an answer it never says `yes`**: no network, a timeout, a bad signature or an expired list all give `review`. Zero runtime dependencies; Web Crypto only (Node 20+, Deno, Bun, browsers, edge).

## With x402-fetch (or @x402/fetch)

Wrap the `fetch` you hand to the x402 client:

```ts
import { wrapFetchWithPayment } from 'x402-fetch'
import { withPaymentCheck, PaymentBlocked } from '@agora402/check'

const fetchWithPayment = wrapFetchWithPayment(withPaymentCheck(fetch), account)

try {
  const res = await fetchWithPayment('https://api.example.com/paid')
} catch (e) {
  if (e instanceof PaymentBlocked) console.warn('not paid:', e.check.reasons)
}
```

## With x402-axios

Add the check **before** `withPaymentInterceptor` (axios runs response interceptors in the order they were added):

```ts
import axios from 'axios'
import { withPaymentInterceptor } from 'x402-axios'
import { withPaymentCheckAxios } from '@agora402/check'

const api = withPaymentInterceptor(withPaymentCheckAxios(axios.create({ baseURL: 'https://api.example.com' })), account)
```

## By hand, or from an agent with MCP

```ts
import { checkBeforePaying } from '@agora402/check'

// paymentRequired: the 402 JSON (v1 or v2), its text, or the PAYMENT-REQUIRED header value
const { decision, reasons } = await checkBeforePaying(url, paymentRequired)
```

Agents that speak MCP can ask the same question as a tool. Agora402's server is in the official MCP registry as `com.agora402/agora402`:

```json
{ "mcpServers": { "agora402": { "type": "http", "url": "https://agora402.com/mcp" } } }
```

Tell the agent to call `should_i_pay` with `{ url, payment_required }` before paying, and not to pay on `no`. (The Spanish name `conviene_pagar` still answers, as an alias.) If the agent pays through its own code (an MCP server that wraps an x402 client), put `withPaymentCheck` under that client as above.

## Online or offline

| | `mode: 'online'` (default) | `mode: 'offline'` |
|---|---|---|
| How | `POST https://agora402.com/v1/conviene-pagar` for each 402 | Downloads the signed list (`/v1/lista-firmada`) once a day and checks locally |
| Agora402 sees | the URL and the 402 | nothing about your purchases |
| Extra signals | recent payTo changes, live sanctions | — |

```ts
const fetchChecked = withPaymentCheck(fetch, { mode: 'offline' })
```

The list is signed with Agora402's Ed25519 key, published at [/.well-known/agora402/llave.json](https://agora402.com/.well-known/agora402/llave.json) and [did.json](https://agora402.com/.well-known/did.json) (`did:web:agora402.com#llave-1`). The package pins that key; it checks the signature, the 24-hour validity, and that the rows give the signed Merkle root (RFC 9162) before trusting a single row. A list that fails any check is not used.

## Options

| option | default | |
|---|---|---|
| `mode` | `'online'` | `'online'` or `'offline'` |
| `blockOnReview` | `false` | also block `review` |
| `onReview(check)` | — | called when a `review` is let through |
| `timeoutMs` | `5000` | per request to Agora402 |
| `fetch` | `globalThis.fetch` | the fetch used to talk to Agora402 (never the paying one) |
| `keys` | Agora402's published key | keys accepted for the list signature |
| `list` | — | offline: a list you already downloaded |
| `baseUrl` | `https://agora402.com` | |
| `paidFetch` | — | online: a fetch that can pay, used only if Agora402 answers 402 |
| `client` | `@agora402/check/<version>` | the name sent in `agora402-cliente` |

Each result is `{ decision, reasons: [{ code, decision, message }], mode, url, details }`, plus `fallback` when an online check was answered from the signed list.

**If Agora402 ever limits or charges for online checks.** Today the online check is free. If Agora402 answers `429` (too many checks) or `402` (payment required), the checker falls back to the signed list on its own (`mode: 'offline'`) and says why in `fallback` (`rate_limited` or `payment_required`, with `retryAfter` when sent); if the list is not usable either, `review` as always, never `yes`. Optional: pass `paidFetch` (a fetch that can pay, e.g. the bare x402-wrapped fetch, not one wrapped with `withPaymentCheck`) and a `402` is retried once through it; a `429` is never paid. The package still never sees keys or signatures.

**Client name.** Online checks and list downloads send the header `agora402-cliente: @agora402/check/<version>` (or your `client` option, e.g. your integration's name). It names software only: never a wallet, a user or an address. Codes: `payee_changed`, `payee_sanctioned`, `service_suspended` (no); `price_increased`, `payee_changed_recently`, `unknown_endpoint`, `no_payable_options`, `no_reference`, `unusual_option`, `service_inactive`, `list_expired`, `list_unavailable`, `agora402_unreachable`, `request_rejected` (review).

## Limits

- `yes` means "nothing measured says otherwise", not "safe".
- Endpoints Agora402 never measured are `review` (`unknown_endpoint`).
- Offline mode does not check anchoring: today the signed list is not anchored in a public log, so its signature proves Agora402 issued it, not that every client got the same one. Every construction, and a dependency-free script that checks the probe's sealed runs, are on [agora402.com/verify](https://agora402.com/verify) and in [agora402-verify](https://github.com/luisbanasco-hub/agora402-verify).
- Agora402 holds no money: every payment goes straight from your agent to the seller.

## Links

- Every framework (Vercel AI SDK, LangChain, AgentKit, Python, MCP): [agora402.com/integrations](https://agora402.com/integrations)
- Source, specification and test vectors: [github.com/luisbanasco-hub/agora402-verify](https://github.com/luisbanasco-hub/agora402-verify/tree/main/packages/check)
- Changes: [CHANGELOG.md](CHANGELOG.md)

MIT · [agora402.com](https://agora402.com)
