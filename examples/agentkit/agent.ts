// Agora402 + Coinbase AgentKit: an action provider that asks Agora402 "should I pay this x402 402?".
// Add it to the AgentKit you already have, next to the provider that pays, and tell the agent to call
// check_x402_payment before any paid request:
//
//   const agentkit = await AgentKit.from({ walletProvider, actionProviders: [agora402ActionProvider(), x402ActionProvider()] })
//
// The two actions never touch the wallet, pay or sign: they read a 402 and ask Agora402. This file runs
// on its own, without a wallet or any key (Node 22.18+ or `npx tsx`):
//
//   npm install @coinbase/agentkit zod
//   X402_URL=https://<an x402 endpoint> node agent.ts
//
// Without X402_URL it searches Agora402's catalog instead. AGORA402_URL changes the server
// (default https://agora402.com).
import { customActionProvider, type WalletProvider } from '@coinbase/agentkit'
import { z } from 'zod/v3' // AgentKit 0.10 takes zod 3 schemas; zod >= 3.25 and zod 4 both ship 'zod/v3'
import { pathToFileURL } from 'node:url'

const agora402 = () => (process.env.AGORA402_URL ?? 'https://agora402.com').replace(/\/+$/, '')
const CLIENT = { 'agora402-cliente': 'agora402-examples/agentkit' } // names the software, never a user

type Decision = 'yes' | 'review' | 'no'
const ADVICE: Record<Decision, string> = {
  yes: 'Nothing Agora402 measured says otherwise; you may pay. It is not a guarantee.',
  review: 'Do not pay automatically: tell the user what changed and pay only if they confirm.',
  no: 'Do not pay this 402.',
}

/** POST /v1/should-i-pay. Any failure is `review`, never `yes`. */
export async function checkPayment(url: string, paymentRequired: string) {
  try {
    const res = await fetch(`${agora402()}/v1/should-i-pay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...CLIENT },
      body: JSON.stringify({ url, payment_required: paymentRequired }),
      signal: AbortSignal.timeout(5000),
    })
    const body = await res.json()
    if (!res.ok || !Array.isArray(body?.reasons)) throw new Error(body?.message ?? `HTTP ${res.status}`)
    const reasons = body.reasons.map((m: { reason: string; verdict: string; text?: string }) => ({ code: m.reason, decision: m.verdict, text: m.text ?? '' }))
    const decision: Decision =
      body.verdict === 'no' || reasons.some((r: { decision: string }) => r.decision === 'no') ? 'no' : body.verdict === 'yes' && reasons.length === 0 ? 'yes' : 'review'
    return { decision, advice: ADVICE[decision], reasons }
  } catch (e) {
    return { decision: 'review' as Decision, advice: ADVICE.review, reasons: [{ code: 'agora402_unreachable', decision: 'review', text: String((e as Error).message ?? e) }] }
  }
}

/** GET /v1/services: Agora402's catalog of measured x402 services. Read-only and free. */
export async function findService(query: string, maxPriceUsd?: string) {
  const q = new URLSearchParams({ query, limit: '5', sponsored: 'false', ...(maxPriceUsd ? { max_price_usd: maxPriceUsd } : {}) })
  try {
    const res = await fetch(`${agora402()}/v1/services?${q}`, { headers: CLIENT, signal: AbortSignal.timeout(5000) })
    if (!res.ok) return { ok: false, message: `Agora402 answered HTTP ${res.status}` }
    const body = await res.json()
    return {
      ok: true,
      results: (body.results ?? []).map((r: Record<string, any>) => ({
        serviceId: r.service_id,
        name: r.name,
        minPriceUsd: r.min_price_usd,
        networks: r.networks,
        seller: r.seller?.domain ?? null,
        details: `${agora402()}/v1/services/${encodeURIComponent(r.service_id)}`,
      })),
    }
  } catch (e) {
    return { ok: false, message: `Agora402 could not be reached: ${(e as Error).message}` }
  }
}

// TypeScript compares your zod schema type with AgentKit's own copy of zod 3 and can run out of memory
// doing it. At runtime AgentKit only calls `.parse`, so the schema is handed over untyped.
const untyped = (schema: z.ZodTypeAny) => schema as never

export function agora402ActionProvider() {
  return customActionProvider<WalletProvider>([
    {
      name: 'check_x402_payment',
      description:
        'Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it. It compares the 402 with the price and payTo it measured for that endpoint. ' +
        'Answers decision `no` (do not pay), `review` (do not pay automatically) or `yes` (nothing measured says otherwise; not a guarantee). It never pays.',
      schema: untyped(
        z.object({
          url: z.string().describe('The URL that answered 402, exactly as called (https).'),
          paymentRequired: z.string().describe('The 402 as received: the PAYMENT-REQUIRED header value (x402 v2) or the JSON body (x402 v1).'),
        }),
      ),
      // One argument: AgentKit never hands these actions the wallet.
      invoke: async (args: { url: string; paymentRequired: string }) => JSON.stringify(await checkPayment(args.url, args.paymentRequired)),
    },
    {
      name: 'find_x402_service',
      description: "Search Agora402's catalog of x402 services (APIs that charge per call), with the measured price and networks. Read-only and free.",
      schema: untyped(
        z.object({
          query: z.string().max(200).describe('What the service should do, in plain words.'),
          maxPriceUsd: z.string().optional().describe('Maximum price per call in US dollars, e.g. "0.01".'),
        }),
      ),
      invoke: async (args: { query: string; maxPriceUsd?: string }) => JSON.stringify(await findService(args.query, args.maxPriceUsd)),
    },
  ])
}

/** One unpaid request to read the 402 (x402 servers answer it without charging). Never sends a payment. */
export async function read402(url: string): Promise<string | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (res.status !== 402) return null
  return res.headers.get('payment-required') ?? (await res.text())
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // No AgentKit.from here: that needs a wallet. The actions don't use one, so they are listed without it.
  const actions = agora402ActionProvider().getActions(undefined as unknown as WalletProvider)
  const named = (n: string) => actions.find((a) => a.name.endsWith(n))!
  console.log('actions:', actions.map((a) => a.name).join(', '))
  const url = process.env.X402_URL
  const pr = url ? await read402(url) : null
  if (url && pr === null) console.log(`${url} did not answer 402: nothing to pay.`)
  else if (url && pr) console.log(await named('check_x402_payment').invoke({ url, paymentRequired: pr }))
  else console.log(await named('find_x402_service').invoke({ query: 'weather forecast', maxPriceUsd: '0.01' }))
}
