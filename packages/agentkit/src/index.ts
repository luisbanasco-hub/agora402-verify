// @agora402/agentkit: an AgentKit action provider that checks each x402 402 with Agora402 before the
// agent pays it. Hand it AgentKit's own x402 provider and use it in its place:
//
//   const agentkit = await AgentKit.from({ walletProvider, actionProviders: [agora402ActionProvider({ x402: x402ActionProvider() })] })
//
// It exposes the x402 provider's actions unchanged, except the two that pay
// (`retry_http_request_with_x402`, `make_http_request_with_x402`): before they run, the provider reads the
// 402 the URL answers (one unpaid request: x402 servers answer it without charging), asks Agora402, and on
// `no` returns «payment blocked» instead of calling the action. It also adds check_x402_payment and
// find_x402_service. It never touches the wallet: it passes it through to the x402 provider and nothing else.

import { ActionProvider, type Action, type Network, type WalletProvider } from '@coinbase/agentkit'
import { z } from 'zod'
import {
  CHECK_TOOL,
  FIND_TOOL,
  createChecker,
  paymentRequiredOf,
  runCheckTool,
  runFindTool,
  toToolResult,
  type Check,
  type CheckToolResult,
  type Checker,
  type ToolOptions,
} from '@agora402/check'

export { CHECK_TOOL_NAME, FIND_TOOL_NAME } from '@agora402/check'
export type { CheckToolResult, FindToolResult, FoundService, ToolOptions } from '@agora402/check'

/** The actions of AgentKit's x402 provider (0.10) that pay. AgentKit prefixes them with the class name. */
export const PAYING_ACTIONS = ['retry_http_request_with_x402', 'make_http_request_with_x402'] as const
const isPaying = (name: string) => PAYING_ACTIONS.some((a) => name === a || name.endsWith(`_${a}`))

export interface Agora402ActionProviderOptions extends ToolOptions {
  /** AgentKit's x402 provider (`x402ActionProvider()`): its paying actions run only after the check. */
  x402?: ActionProvider<WalletProvider>
  /** Also block `review` (default: only `no` blocks; `review` runs and the result carries the warning). */
  blockOnReview?: boolean
  /** Called on every check of a paying action, before it runs or is blocked. */
  onCheck?: (check: Check, action: string) => void | Promise<void>
  /** The fetch used to read the 402 (an unpaid request to the seller). Default `globalThis.fetch`. Never the paying one. */
  probeFetch?: typeof fetch
}

export const CheckPaymentSchema = z.object({
  url: z.string().describe(String(CHECK_TOOL.inputSchema.properties.url!.description)),
  paymentRequired: z.string().describe(String(CHECK_TOOL.inputSchema.properties.paymentRequired!.description)),
})

export const FindServiceSchema = z.object({
  query: z.string().max(200).describe(String(FIND_TOOL.inputSchema.properties.query!.description)),
  networks: z.array(z.string()).optional().describe(String(FIND_TOOL.inputSchema.properties.networks!.description)),
  maxPriceUsd: z.string().regex(/^[0-9]+(\.[0-9]+)?$/).optional().describe(String(FIND_TOOL.inputSchema.properties.maxPriceUsd!.description)),
  limit: z.number().int().min(1).max(50).optional().describe(String(FIND_TOOL.inputSchema.properties.limit!.description)),
})

type RequestArgs = { url?: unknown; method?: unknown; headers?: unknown; queryParams?: unknown; body?: unknown }

/** The request the x402 action is about to make, without payment: same URL, query, method, headers and body. */
function unpaidRequest(args: RequestArgs): { url: string; init: RequestInit } | null {
  if (typeof args.url !== 'string') return null
  let url: URL
  try {
    url = new URL(args.url)
  } catch {
    return null
  }
  if (args.queryParams && typeof args.queryParams === 'object') for (const [k, v] of Object.entries(args.queryParams)) if (typeof v === 'string') url.searchParams.append(k, v)
  const method = typeof args.method === 'string' ? args.method : 'GET'
  const headers: Record<string, string> = {}
  if (args.headers && typeof args.headers === 'object') for (const [k, v] of Object.entries(args.headers)) if (typeof v === 'string') headers[k] = v
  const withBody = ['POST', 'PUT', 'PATCH'].includes(method) && args.body !== undefined && args.body !== null
  if (withBody) headers['Content-Type'] = 'application/json'
  const finalUrl = args.queryParams && Object.keys(args.queryParams as object).length > 0 ? url.toString() : args.url
  return { url: finalUrl, init: { method, headers, body: withBody ? JSON.stringify(args.body) : undefined } }
}

const blocked = (action: string, r: CheckToolResult) =>
  JSON.stringify({ error: true, status: 'payment_blocked_by_agora402', message: `Agora402 check: ${r.advice} The ${action} action was not run and nothing was paid.`, check: r }, null, 2)

/**
 * The provider. Its own actions (check_x402_payment, find_x402_service) need no wallet; the guarded x402
 * actions get the wallet exactly as AgentKit gives it, untouched.
 */
export class Agora402ActionProvider extends ActionProvider<WalletProvider> {
  private readonly checker: Checker
  constructor(private readonly options: Agora402ActionProviderOptions = {}) {
    super('agora402', [])
    this.checker = options.checker ?? createChecker(options)
  }

  supportsNetwork = (network: Network): boolean => (this.options.x402 ? this.options.x402.supportsNetwork(network) : true)

  /** Reads the 402 the paying action would pay and checks it. `null`: the URL did not answer 402 (nothing to pay yet). */
  async checkBeforeAction(args: RequestArgs): Promise<Check | null> {
    const req = unpaidRequest(args)
    if (!req) return null
    const f = this.options.probeFetch ?? globalThis.fetch
    let res: Response
    try {
      res = await f(req.url, req.init)
    } catch {
      return null // the x402 action will meet the same failure and report it
    }
    if (res.status !== 402) return null
    return this.checker.check(req.url, await paymentRequiredOf(res))
  }

  getActions(walletProvider: WalletProvider): Action[] {
    const own: Action[] = [
      { name: CHECK_TOOL.name, description: CHECK_TOOL.description, schema: CheckPaymentSchema, invoke: async (args) => JSON.stringify(await runCheckTool(args, { ...this.options, checker: this.checker })) },
      { name: FIND_TOOL.name, description: FIND_TOOL.description, schema: FindServiceSchema, invoke: async (args) => JSON.stringify(await runFindTool(args, this.options)) },
    ]
    const inner = this.options.x402?.getActions(walletProvider) ?? []
    return [
      ...own,
      ...inner.map((a): Action => {
        if (!isPaying(a.name)) return a
        return {
          ...a,
          description: `${a.description}\nBefore paying, Agora402 checks the 402 (price and payTo against what it measured); a payment it flags is not made.`,
          invoke: async (args) => {
            const c = await this.checkBeforeAction(args as RequestArgs)
            if (!c) return a.invoke(args)
            await this.options.onCheck?.(c, a.name)
            const r = toToolResult(c)
            if (c.decision === 'no' || (c.decision === 'review' && this.options.blockOnReview)) return blocked(a.name, r)
            const out = await a.invoke(args)
            return c.decision === 'review' ? `${out}\n\nAgora402 check (review): ${r.reasons.map((x) => x.message).join(' ')}` : out
          },
        }
      }),
    ]
  }
}

export const agora402ActionProvider = (options: Agora402ActionProviderOptions = {}) => new Agora402ActionProvider(options)
