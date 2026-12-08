// Agora402 + LangChain JS: an agent that asks Agora402 "should I pay this x402 402?" before paying.
// It never pays, signs or holds a key: it reads a 402 and asks. Run it with Node 22.18+ (or `npx tsx`):
//
//   npm install langchain @langchain/core @langchain/openai zod
//   OPENAI_API_KEY=... OPENAI_MODEL=<a tool-calling model> X402_URL=https://<an x402 endpoint> node agent.ts
//
// Without X402_URL the agent only searches Agora402's catalog. AGORA402_URL changes the server
// (default https://agora402.com). PROMPT replaces the prompt.
import { createAgent, tool } from 'langchain'
import type { BaseChatModel } from '@langchain/core/language_models/chat_models'
import { ChatOpenAI } from '@langchain/openai'
import { z } from 'zod'
import { pathToFileURL } from 'node:url'

const agora402 = () => (process.env.AGORA402_URL ?? 'https://agora402.com').replace(/\/+$/, '')
const CLIENT = { 'agora402-cliente': 'agora402-examples/langchain' } // names the software, never a user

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

// Tools return JSON text: that is what the model reads.
export const agora402Tools = [
  tool(async ({ url, paymentRequired }) => JSON.stringify(await checkPayment(url, paymentRequired)), {
    name: 'check_x402_payment',
    description:
      'Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it. It compares the 402 with the price and payTo it measured for that endpoint. ' +
      'Answers decision `no` (do not pay), `review` (do not pay automatically) or `yes` (nothing measured says otherwise; not a guarantee). It never pays.',
    schema: z.object({
      url: z.string().describe('The URL that answered 402, exactly as called (https).'),
      paymentRequired: z.string().describe('The 402 as received: the PAYMENT-REQUIRED header value (x402 v2) or the JSON body (x402 v1).'),
    }),
  }),
  tool(async ({ query, maxPriceUsd }) => JSON.stringify(await findService(query, maxPriceUsd)), {
    name: 'find_x402_service',
    description: "Search Agora402's catalog of x402 services (APIs that charge per call), with the measured price and networks. Read-only and free.",
    schema: z.object({
      query: z.string().max(200).describe('What the service should do, in plain words.'),
      maxPriceUsd: z.string().optional().describe('Maximum price per call in US dollars, e.g. "0.01".'),
    }),
  }),
]

/** One unpaid request to read the 402 (x402 servers answer it without charging). Never sends a payment. */
export async function read402(url: string): Promise<string | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (res.status !== 402) return null
  return res.headers.get('payment-required') ?? (await res.text())
}

export async function promptFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (env.PROMPT) return env.PROMPT
  if (!env.X402_URL) return 'Find an x402 service for weather forecasts that costs less than $0.01 per call, and tell me what Agora402 measured.'
  const pr = await read402(env.X402_URL)
  if (pr === null) return `I called ${env.X402_URL} and it did not answer 402, so there is nothing to pay. Say so.`
  return `I called ${env.X402_URL} and got this 402:\n${pr}\nShould I pay it? Check it with Agora402 first and explain the answer.`
}

const SYSTEM = 'You help an agent decide whether to pay x402 endpoints. Never pay. Before recommending a payment, always call check_x402_payment and follow its advice.'

export async function runAgent(model: BaseChatModel, prompt: string) {
  const agent = createAgent({ model, tools: agora402Tools, systemPrompt: SYSTEM })
  return agent.invoke({ messages: [{ role: 'user', content: prompt }] })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) throw new Error('Set OPENAI_API_KEY and OPENAI_MODEL (any tool-calling model your account can use).')
  const { messages } = await runAgent(new ChatOpenAI({ model: process.env.OPENAI_MODEL }), await promptFromEnv())
  console.log(messages.at(-1)?.content)
}
