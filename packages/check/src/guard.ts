// Guards for x402 clients. They sit UNDER the client that signs the payment, so they see the 402
// first: on `no` they throw `PaymentBlocked` and the client never gets to sign. They never see a
// wallet, a key or a signature.

import { createChecker, type Check, type CheckOptions, type Checker } from './check.js'
import { paymentRequiredOf } from './payment-required.js'

/** Thrown when the check says not to pay. The x402 client never signs. */
export class PaymentBlocked extends Error {
  readonly check: Check
  constructor(check: Check) {
    super(`Agora402 check blocked the payment to ${check.url}: ${check.reasons.map((r) => r.code).join(', ')}`)
    this.name = 'PaymentBlocked'
    this.check = check
  }
}

export interface GuardOptions extends CheckOptions {
  /** Also block `review` (default: only `no` blocks; `review` passes and calls `onReview`). */
  blockOnReview?: boolean
  /** Called on `review` when it is let through. */
  onReview?: (check: Check) => void | Promise<void>
  /** Share one checker (and its list) between guards. */
  checker?: Checker
}

async function decideOn(c: Check, o: GuardOptions): Promise<void> {
  if (c.decision === 'no' || (c.decision === 'review' && o.blockOnReview)) throw new PaymentBlocked(c)
  if (c.decision === 'review') await o.onReview?.(c)
}

const urlOf = (input: Parameters<typeof fetch>[0]): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)

/**
 * Wraps a `fetch`: when the server answers 402, the 402 is checked before the response goes back to the
 * x402 client wrapping this fetch. Everything else passes untouched and nothing is sent to Agora402.
 *
 *   const fetchWithPayment = wrapFetchWithPayment(withPaymentCheck(fetch), account)
 */
export function withPaymentCheck(base: typeof fetch = globalThis.fetch, options: GuardOptions = {}): typeof fetch {
  const checker = options.checker ?? createChecker(options)
  return async (input, init) => {
    const res = await base(input, init)
    if (res.status !== 402) return res
    const url = urlOf(input)
    await decideOn(await checker.check(url, await paymentRequiredOf(res)), options)
    return res
  }
}

/** The bits of an axios instance the guard uses (no axios import). */
export interface AxiosLike {
  interceptors: { response: { use(onFulfilled?: ((v: never) => unknown) | null, onRejected?: ((e: unknown) => unknown) | null): number } }
  getUri?(config?: unknown): string
}

function headerOf(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const h = headers as { get?: (n: string) => unknown } & Record<string, unknown>
  if (typeof h.get === 'function') {
    const v = h.get(name)
    if (typeof v === 'string') return v
  }
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === name && typeof v === 'string') return v
  return undefined
}

/**
 * Adds the check to an axios instance. Call it BEFORE `withPaymentInterceptor` from x402-axios: axios runs
 * response interceptors in the order they were added, so the 402 is checked before the x402 interceptor signs.
 */
export function withPaymentCheckAxios<T extends AxiosLike>(instance: T, options: GuardOptions = {}): T {
  const checker = options.checker ?? createChecker(options)
  instance.interceptors.response.use(null, async (error: unknown) => {
    const e = error as { response?: { status?: number; headers?: unknown; data?: unknown }; config?: { url?: string } } | null
    if (!e || e.response?.status !== 402) throw error
    const pr = headerOf(e.response.headers, 'payment-required') ?? e.response.data
    const url = instance.getUri ? instance.getUri(e.config) : String(e.config?.url ?? '')
    await decideOn(await checker.check(url, pr), options)
    throw error // let the x402 interceptor handle the 402 as usual
  })
  return instance
}
