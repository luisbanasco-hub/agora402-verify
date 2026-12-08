# Agora402 + Coinbase AgentKit

An action provider with two actions: `check_x402_payment` (should I pay this 402?) and `find_x402_service` (search Agora402's catalog). The actions never touch the wallet, pay or sign.

Run it on its own, with no wallet and no key:

```sh
npm install @coinbase/agentkit zod
X402_URL=https://<an x402 endpoint> node agent.ts     # Node 22.18+, or: npx tsx agent.ts
```

Without `X402_URL` it searches the catalog. `AGORA402_URL` changes the server.

In your agent, add it next to the provider that pays, and tell the agent to call `check_x402_payment` before any paid request and not to pay on `no`:

```ts
const agentkit = await AgentKit.from({ walletProvider, actionProviders: [agora402ActionProvider(), x402ActionProvider()] })
```

This only gives the agent the check; it does not stop a payment by itself. To block paying actions on `no` automatically, see `@agora402/agentkit` on [agora402.com/integrations](https://agora402.com/integrations) (not on npm yet).

**Telemetry:** AgentKit 0.10 itself sends an analytics event to Coinbase (`cca-lite.coinbase.com`) on every action call, with the action name (and, for actions that use the wallet, its address and network). It has no switch to turn it off. For these two actions the event carries the action name only, not the URL or the 402 (checked in the test).

Tested with `@coinbase/agentkit` 0.10.4 inside a real `AgentKit.from`, against a local Agora402 with recorded data. More: [examples](../).
