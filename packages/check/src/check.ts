// «Should I pay?» Two ways to ask, both read-only:
//
// - online: POST the URL and the 402 to Agora402 (`/v1/conviene-pagar`, the `conviene_pagar` MCP
//   tool). Richest answer (recent payTo changes, live sanctions), but Agora402 sees what you buy.
// - offline: download the signed list once a day, verify it, and compare each 402 locally.
//   Nothing about the purchase leaves the process.
//
// Hard rules: this never touches money or keys (it only reads the 402 and answers), and without an
// answer it never says `yes`: no network, timeout, bad signature or expired list → `review`.
//
// If Agora402 ever answers 402 (the online check costs something) or 429 (too many checks), the
// online check falls back to the signed list on its own and says why in `fallback`. Today Agora402
// charges nothing; this is here so copies installed now keep working the day that changes. Only if
// you pass `paidFetch` (a fetch that can pay, e.g. your x402 client) is a 402 retried through it.

import { verifyList, AGORA402_PUBLIC_KEY, type AcceptedKey, type ListRow, type VerifiedList } from './list.js'
import { compareAmounts, readPaymentRequired, sameAddress, MAX_PAYMENT_REQUIRED } from './payment-required.js'
import { AGORA402_CODES, decide, reason, sortReasons, type Decision, type Reason } from './reasons.js'

export const DEFAULT_BASE_URL = 'https://agora402.com'
export const CHECK_PATH = '/v1/conviene-pagar'
export const LIST_PATH = '/v1/lista-firmada'
/** The list is re-downloaded at most once a day (sooner only if it expires). */
export const LIST_REFRESH_MS = 24 * 60 * 60 * 1000
/** After a failed download, wait this long before trying again. */
export const LIST_RETRY_MS = 60 * 1000
export const DEFAULT_TIMEOUT_MS = 5000
const MAX_URL = 2048
/** Kept equal to package.json by the tests. */
export const PACKAGE_VERSION = '0.1.0'
/** The header that names the client to Agora402 (software name only; never a wallet or a user). */
export const CLIENT_HEADER = 'agora402-cliente'
export const DEFAULT_CLIENT = `@agora402/check/${PACKAGE_VERSION}`
const CLIENT_NAME = /^[a-z0-9@][a-z0-9@/._+-]{0,63}$/

/** Why an online check was answered from the signed list instead. */
export interface Fallback {
  /** `payment_required`: Agora402 answered 402. `rate_limited`: it answered 429. */
  reason: 'payment_required' | 'rate_limited'
  status: 402 | 429
  /** Seconds, from `Retry-After`, when Agora402 sent it. */
  retryAfter?: number
  message: string
}

export interface Check {
  decision: Decision
  reasons: Reason[]
  mode: 'online' | 'offline'
  url: string
  /** Online: Agora402's full answer (`conviene-pagar/v1`). Offline: the list row compared against, or `null`. */
  details: unknown
  /** Present when an online check got 402 or 429 and was answered from the signed list (`mode: 'offline'`). */
  fallback?: Fallback
}

export interface CheckOptions {
  /** `online` asks Agora402 for every 402; `offline` uses the signed list. Default `online`. */
  mode?: 'online' | 'offline'
  /** Default `https://agora402.com`. */
  baseUrl?: string
  /** The fetch used to talk to Agora402 (never the paying one). Default `globalThis.fetch`. */
  fetch?: typeof fetch
  /**
   * Optional: a fetch that can pay Agora402 (e.g. an x402-wrapped fetch). Only used if Agora402 answers
   * 402 to an online check; without it, a 402 falls back to the signed list. Pass the bare paying
   * fetch, not one wrapped with `withPaymentCheck`. The package still never sees keys or signatures.
   */
  paidFetch?: typeof fetch
  /** The client name sent in the `agora402-cliente` header (e.g. your integration). Default `@agora402/check/<version>`. */
  client?: string
  /** Per request to Agora402. Default 5000. */
  timeoutMs?: number
  /** Offline: keys accepted for the list signature. Default: Agora402's published key, pinned in the package. */
  keys?: readonly AcceptedKey[]
  /** Offline: a list response you already have (e.g. downloaded by a cron job); it is verified and not downloaded. */
  list?: unknown
  now?: () => Date
}

export interface Checker {
  check(url: string, paymentRequired: unknown): Promise<Check>
  /** Offline: the verified list in use, downloading it if needed; `null` if there is none. */
  list(): Promise<VerifiedList | null>
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** URL as Agora402 compares it: https, lowercase host, no fragment, no trailing slash; with or without the query. */
export function urlKey(u: string, withQuery: boolean): string | null {
  let x: URL
  try {
    x = new URL(u)
  } catch {
    return null
  }
  if (x.protocol !== 'https:' || x.username || x.password) return null
  const path = x.pathname.length > 1 ? x.pathname.replace(/\/+$/, '') : '/'
  return `https://${x.host.toLowerCase()}${path}${withQuery ? x.search : ''}`
}

function rowOf(rows: readonly ListRow[], url: string): ListRow | null {
  for (const withQuery of [true, false]) {
    const key = urlKey(url, withQuery)
    if (key === null) return null
    const row = rows.find((r) => urlKey(r.url, withQuery) === key)
    if (row) return row
  }
  return null
}

const done = (mode: Check['mode'], url: string, reasons: Reason[], details: unknown): Check => {
  const sorted = sortReasons(reasons)
  return { decision: decide(sorted), reasons: sorted, mode, url, details }
}

/**
 * Compares a 402 with a verified list, offline. Never more permissive than Agora402's own hook:
 * every option on a measured network must pay a measured payTo, and an asset nobody measured is `review`.
 */
export function checkAgainstList(list: VerifiedList, url: string, paymentRequired: unknown, now: Date): Check {
  if (Math.floor(now.getTime() / 1000) > list.content.validUntil) return done('offline', url, [reason('list_expired')], null)
  const reasons: Reason[] = []
  const read = readPaymentRequired(paymentRequired)
  const options = read.ok ? read.options : []
  if (options.length === 0) reasons.push(reason('no_payable_options'))
  const row = rowOf(list.rows, url)
  if (!row) reasons.push(reason('unknown_endpoint'))
  else if (row.estado === 'suspendida') reasons.push(reason('service_suspended'))
  else if (row.estado !== 'activa') reasons.push(reason('service_inactive'))
  for (const o of options) {
    if (!row) break
    if (!o.standard) reasons.push(reason('unusual_option'))
    const onNetwork = row.opciones.filter((m) => m.red === o.network)
    if (onNetwork.length === 0) {
      reasons.push(reason('no_reference'))
      continue
    }
    if (onNetwork.some((m) => m.sancionado && sameAddress(o.network, m.pay_to, o.payTo))) reasons.push(reason('payee_sanctioned'))
    const payee = onNetwork.filter((m) => sameAddress(o.network, m.pay_to, o.payTo))
    if (payee.length === 0) reasons.push(reason('payee_changed'))
    // A mixed-case EVM address is a checksum claim: it has to be the measured one byte for byte.
    else if (o.network.startsWith('eip155:') && /[a-f]/.test(o.payTo) && /[A-F]/.test(o.payTo) && !payee.some((m) => m.pay_to === o.payTo)) reasons.push(reason('unusual_option'))
    const sameAsset = onNetwork.filter((m) => sameAddress(o.network, m.activo, o.asset))
    if (sameAsset.length === 0) {
      reasons.push(reason('no_reference'))
      continue
    }
    const cmp = sameAsset.map((m) => compareAmounts(o.amount, m.monto))
    if (cmp.some((c) => c === null)) reasons.push(reason('no_reference'))
    // As Agora402 does: same as some measured amount is fine; above the cheapest measured one is a price increase.
    else if (!cmp.some((c) => c === 0) && cmp.some((c) => c! > 0)) reasons.push(reason('price_increased'))
  }
  return done('offline', url, reasons, row)
}

async function withTimeout(f: typeof fetch, input: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    return await f(input, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}

const fromAgora402 = (x: unknown): Exclude<Decision, 'yes'> | null => (x === 'no' ? 'no' : x === 'revisar' ? 'review' : null)

/** Reads a `conviene-pagar/v1` answer. Anything unexpected is `review`, never `yes`. */
export function readAgora402Answer(url: string, body: unknown): Check {
  const unreachable = (message?: string) => done('online', url, [reason('agora402_unreachable', message ? { message } : {})], body)
  if (!isObject(body) || !Array.isArray(body.motivos)) return unreachable('Agora402 answered something that is not a conviene-pagar/v1.')
  const verdict = body.conviene
  if (verdict !== 'si' && verdict !== 'revisar' && verdict !== 'no') return unreachable('Agora402 answered without a verdict.')
  const reasons: Reason[] = []
  for (const m of body.motivos as unknown[]) {
    if (!isObject(m) || typeof m.motivo !== 'string') continue
    const code = AGORA402_CODES[m.motivo]
    const decision = fromAgora402(m.conviene) ?? 'review'
    if (code) reasons.push(reason(code, { agora402Code: m.motivo, decision: decision === 'no' ? 'no' : reason(code).decision }))
    else reasons.push(reason('other', { agora402Code: m.motivo, decision, ...(typeof m.texto === 'string' ? { message: m.texto } : {}) }))
  }
  // The verdict and the reasons have to agree; if they don't, the stricter one wins.
  if (verdict !== 'si' && !reasons.some((r) => r.decision === fromAgora402(verdict))) reasons.push(reason('other', { agora402Code: 'conviene', decision: fromAgora402(verdict)! }))
  return done('online', url, reasons, body)
}

const clientName = (c: string | undefined): string => {
  const t = c?.trim().toLowerCase()
  return t && CLIENT_NAME.test(t) ? t : DEFAULT_CLIENT
}

function fallbackOf(res: Response): Fallback {
  const s = res.headers.get('retry-after')
  const secs = s !== null && /^\d{1,9}$/.test(s.trim()) ? Number(s.trim()) : undefined
  const f: Fallback =
    res.status === 402
      ? { reason: 'payment_required', status: 402, message: 'Agora402 asked for payment for the online check: answered from the signed list instead.' }
      : { reason: 'rate_limited', status: 429, message: 'Agora402 limited online checks for now: answered from the signed list instead.' }
  if (secs !== undefined) f.retryAfter = secs
  return f
}

type Online = { check: Check } | { fallback: Fallback }

async function askAgora402(url: string, paymentRequired: unknown, o: Required<Pick<CheckOptions, 'baseUrl' | 'timeoutMs'>> & { fetch: typeof fetch; paidFetch?: typeof fetch; client: string }): Promise<Online> {
  if (urlKey(url, true) === null || url.length > MAX_URL) return { check: done('online', url, [reason('unknown_endpoint')], null) }
  if (typeof paymentRequired === 'string' && paymentRequired.trim().length > MAX_PAYMENT_REQUIRED) return { check: done('online', url, [reason('request_rejected')], null) }
  const init = (): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', [CLIENT_HEADER]: o.client },
    body: JSON.stringify({ url, requerimiento_402: typeof paymentRequired === 'string' ? paymentRequired.trim() : paymentRequired }),
  })
  let res: Response
  try {
    res = await withTimeout(o.fetch, `${o.baseUrl}${CHECK_PATH}`, init(), o.timeoutMs)
  } catch {
    return { check: done('online', url, [reason('agora402_unreachable')], null) }
  }
  // 402: pay through the caller's paying fetch if there is one (one try); otherwise, or if that fails, the list.
  if (res.status === 402 && o.paidFetch) {
    const first = res
    try {
      const paid = await withTimeout(o.paidFetch, `${o.baseUrl}${CHECK_PATH}`, init(), o.timeoutMs)
      if (paid.status === 402 || paid.status === 429 || !paid.ok) return { fallback: fallbackOf(paid.status === 429 ? paid : first) }
      res = paid
    } catch {
      return { fallback: fallbackOf(first) }
    }
  }
  if (res.status === 402 || res.status === 429) return { fallback: fallbackOf(res) }
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (res.status === 400) return { check: done('online', url, [reason('request_rejected')], body) }
  if (!res.ok) return { check: done('online', url, [reason('agora402_unreachable', { message: `Agora402 answered HTTP ${res.status}.` })], body) }
  return { check: readAgora402Answer(url, body) }
}

/** A checker keeps the signed list between calls (offline) and the options. */
export function createChecker(options: CheckOptions = {}): Checker {
  const mode = options.mode ?? 'online'
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const keys = options.keys ?? [AGORA402_PUBLIC_KEY]
  const now = options.now ?? (() => new Date())
  const f = (...a: Parameters<typeof fetch>) => (options.fetch ?? globalThis.fetch)(...a)
  const client = clientName(options.client)

  let cached: { list: VerifiedList; at: number } | null = null
  let lastFailure = -Infinity
  let inFlight: Promise<VerifiedList | null> | null = null

  const usable = (t: Date) => cached !== null && Math.floor(t.getTime() / 1000) <= cached.list.content.validUntil

  async function load(): Promise<VerifiedList | null> {
    const t = now()
    if (options.list !== undefined) {
      if (!cached) {
        const r = await verifyList(options.list, { keys, now: t })
        if (r.ok) cached = { list: r, at: t.getTime() }
      }
      return cached?.list ?? null
    }
    const fresh = cached !== null && usable(t) && t.getTime() - cached.at < LIST_REFRESH_MS
    if (fresh || t.getTime() - lastFailure < LIST_RETRY_MS) return usable(t) ? cached!.list : null
    try {
      const res = await withTimeout(f, `${baseUrl}${LIST_PATH}`, { headers: { accept: 'application/json', [CLIENT_HEADER]: client } }, timeoutMs)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const r = await verifyList(await res.json(), { keys, now: t })
      if (!r.ok) throw new Error(r.failure)
      cached = { list: { content: r.content, rows: r.rows }, at: t.getTime() }
    } catch {
      lastFailure = t.getTime()
    }
    return usable(t) ? cached!.list : null
  }

  function list(): Promise<VerifiedList | null> {
    if (!inFlight) inFlight = load().finally(() => (inFlight = null))
    return inFlight
  }

  return {
    list,
    async check(url, paymentRequired) {
      if (mode === 'online') {
        const r = await askAgora402(url, paymentRequired, { baseUrl, timeoutMs, fetch: f, client, ...(options.paidFetch ? { paidFetch: options.paidFetch } : {}) })
        if ('check' in r) return r.check
        // 402 or 429: the signed list answers, and says why. Without a usable list, `review` as always.
        const l = await list()
        const c = l ? checkAgainstList(l, url, paymentRequired, now()) : done('offline', url, [reason('list_unavailable')], null)
        return { ...c, fallback: r.fallback }
      }
      const l = await list()
      if (!l) return done('offline', url, [reason('list_unavailable')], null)
      return checkAgainstList(l, url, paymentRequired, now())
    },
  }
}

const shared = new Map<string, Checker>()

/**
 * «Should I pay?» for one 402. `paymentRequired` is the 402 as you have it: the JSON object (v1 or v2),
 * its text, or the PAYMENT-REQUIRED header value. Without options it asks Agora402 online.
 * Checkers without a custom `fetch`, `list` or clock are reused, so the offline list is downloaded once a day.
 */
export function checkBeforePaying(url: string, paymentRequired: unknown, options: CheckOptions = {}): Promise<Check> {
  const reusable = options.fetch === undefined && options.paidFetch === undefined && options.list === undefined && options.now === undefined
  if (!reusable) return createChecker(options).check(url, paymentRequired)
  const key = JSON.stringify([options.mode ?? 'online', options.baseUrl ?? DEFAULT_BASE_URL, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options.keys ?? null, options.client ?? null])
  let c = shared.get(key)
  if (!c) shared.set(key, (c = createChecker(options)))
  return c.check(url, paymentRequired)
}
