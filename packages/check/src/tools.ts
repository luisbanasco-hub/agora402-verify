// Framework-agnostic tool definitions, shared by the adapters (@agora402/ai-sdk, @agora402/langchain,
// @agora402/agentkit) and mirrored by the Python port (agora402-check). Each tool is a name, a
// description for the model, a JSON Schema for its input and a `run` function that never throws.
//
//   check_x402_payment  «should I pay this 402?», the same answer as `checkBeforePaying`.
//   find_x402_service   searches Agora402's catalog (`GET /v1/servicios`), read-only and free.
//
// Same hard rules as the rest of the package: they read the 402 and answer. They never touch money,
// keys or signatures, and without an answer the check never says `yes`.

import { createChecker, DEFAULT_BASE_URL, DEFAULT_TIMEOUT_MS, type Check, type CheckOptions, type Checker } from './check.js'
import type { Decision } from './reasons.js'

export const CHECK_TOOL_NAME = 'check_x402_payment'
export const FIND_TOOL_NAME = 'find_x402_service'
export const SEARCH_PATH = '/v1/servicios'
/** Agora402's own limits for a search, the same that `GET /v1/servicios` enforces. */
export const QUERY_MAX = 200
export const LIMIT_MAX = 50
export const LIMIT_DEFAULT = 5

/** The JSON Schema of a tool's input (draft 7, the subset every framework accepts). */
export interface ToolInputSchema {
  type: 'object'
  properties: Record<string, Record<string, unknown>>
  required: string[]
  additionalProperties: false
}

export interface ToolDefinition {
  name: string
  description: string
  inputSchema: ToolInputSchema
}

export const CHECK_TOOL: ToolDefinition = {
  name: CHECK_TOOL_NAME,
  description:
    'Before paying an x402 402 (Payment Required), ask Agora402 whether to pay it. Agora402 compares the 402 with the price and payTo it measured for that endpoint, sealed in Bitcoin. ' +
    'Answers `decision`: `no` (do not pay: the payTo changed, is sanctioned, or the service is suspended), `review` (do not pay automatically: the price went up, the endpoint is unknown, or there was no answer) or `yes` (nothing measured says otherwise; not a guarantee). ' +
    'It only reads the 402: it never pays, signs or sees a wallet.',
  inputSchema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'The URL that answered 402, exactly as called (https).' },
      paymentRequired: {
        type: 'string',
        description: 'The 402 exactly as received: the value of the PAYMENT-REQUIRED header (x402 v2), or the JSON body (x402 v1).',
      },
    },
    required: ['url', 'paymentRequired'],
    additionalProperties: false,
  },
}

export const FIND_TOOL: ToolDefinition = {
  name: FIND_TOOL_NAME,
  description:
    "Search Agora402's catalog of x402 services (APIs that charge per call). Results are ordered by quality, from reviews of purchases verified on-chain, and carry the measured price, networks and uptime. " +
    'Read-only and free. Check each 402 with check_x402_payment before paying it.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', maxLength: QUERY_MAX, description: 'What the service should do, in plain words (English or Spanish).' },
      networks: { type: 'array', items: { type: 'string' }, description: 'Only services payable on these CAIP-2 networks, e.g. ["eip155:8453"] for Base.' },
      maxPriceUsd: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$', description: 'Maximum price per call in US dollars, as a decimal string ("0.01").' },
      limit: { type: 'integer', minimum: 1, maximum: LIMIT_MAX, description: `How many results (default ${LIMIT_DEFAULT}).` },
    },
    required: ['query'],
    additionalProperties: false,
  },
}

/** What `check_x402_payment` returns to the model. */
export interface CheckToolResult {
  decision: Decision
  /** One line for the model: what to do with this decision. */
  advice: string
  reasons: { code: string; decision: 'review' | 'no'; message: string }[]
  url: string
  mode: Check['mode']
  /** Why an online check was answered from the signed list (Agora402 answered 402 or 429). */
  fallback?: string
}

export const ADVICE: Readonly<Record<Decision, string>> = {
  yes: 'Nothing Agora402 measured says otherwise; you may pay. It is not a guarantee.',
  review: 'Do not pay automatically: tell the user what changed and pay only if they confirm.',
  no: 'Do not pay this 402.',
}

export function toToolResult(c: Check): CheckToolResult {
  return { decision: c.decision, advice: ADVICE[c.decision], reasons: c.reasons.map((r) => ({ code: r.code, decision: r.decision, message: r.message })), url: c.url, mode: c.mode, ...(c.fallback ? { fallback: c.fallback.message } : {}) }
}

export interface ToolOptions extends CheckOptions {
  /** Share one checker (and its offline list) with other tools or guards. */
  checker?: Checker
  /** find_x402_service: also return Agora402's labelled sponsored offers, apart from the results. Default false. */
  sponsored?: boolean
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** check_x402_payment. Never throws: an unreadable input is `review`, like every other failure. */
export async function runCheckTool(input: unknown, options: ToolOptions = {}): Promise<CheckToolResult> {
  const i = isObject(input) ? input : {}
  const url = typeof i.url === 'string' ? i.url : ''
  const pr = i.paymentRequired ?? i.payment_required
  const checker = options.checker ?? createChecker(options)
  return toToolResult(await checker.check(url, pr))
}

/** One service as find_x402_service returns it. Field names in English; values as Agora402 serves them. */
export interface FoundService {
  serviceId: string
  name: string
  description: string
  category: string
  seller: { name: string; domain: string; verified: boolean }
  minPriceUsd: string | null
  networks: string[]
  quality: number | null
  reputation: string
  verifiedDelivery: boolean
  successRate30d: number | null
  latencyMsP50: number | null
  /** Agora402's full listing, with the endpoint URLs and the measured 402. */
  details: string
}

export type FindToolResult =
  | { ok: true; total: number; results: FoundService[]; sponsored?: unknown[] }
  | { ok: false; error: 'invalid_input' | 'agora402_unreachable'; message: string }

const DECIMAL = /^[0-9]+(\.[0-9]+)?$/
const str = (x: unknown, d = ''): string => (typeof x === 'string' ? x : d)
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The query string for `GET /v1/servicios`, or why the input is not valid. */
export function searchParams(input: unknown, sponsored = false): URLSearchParams | string {
  const i = isObject(input) ? input : {}
  const query = typeof i.query === 'string' ? i.query.trim() : ''
  if (!query) return '`query` is required.'
  if (query.length > QUERY_MAX) return `\`query\` is longer than ${QUERY_MAX} characters.`
  const p = new URLSearchParams({ consulta: query })
  if (i.networks !== undefined) {
    if (!Array.isArray(i.networks) || i.networks.length === 0 || !i.networks.every((n) => typeof n === 'string' && n.trim() !== '')) return '`networks` must be a non-empty list of CAIP-2 strings.'
    p.set('redes', i.networks.map((n: string) => n.trim()).join(','))
  }
  if (i.maxPriceUsd !== undefined) {
    if (typeof i.maxPriceUsd !== 'string' || !DECIMAL.test(i.maxPriceUsd)) return '`maxPriceUsd` must be a decimal string such as "0.01".'
    p.set('precio_max_usd', i.maxPriceUsd)
  }
  const limit = i.limit === undefined ? LIMIT_DEFAULT : i.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX) return `\`limit\` must be an integer from 1 to ${LIMIT_MAX}.`
  p.set('limite', String(limit))
  p.set('patrocinados', sponsored ? 'true' : 'false')
  return p
}

/** Reads a `/v1/servicios` answer into the tool's result. Anything unexpected is `agora402_unreachable`. */
export function readSearchAnswer(body: unknown, baseUrl: string, sponsored = false): FindToolResult {
  if (!isObject(body) || !Array.isArray(body.resultados) || typeof body.total !== 'number') return { ok: false, error: 'agora402_unreachable', message: 'Agora402 answered something that is not a search result.' }
  const results: FoundService[] = []
  for (const r of body.resultados as unknown[]) {
    if (!isObject(r) || typeof r.servicio_id !== 'string') continue
    const v = isObject(r.vendedor) ? r.vendedor : {}
    const rep = isObject(r.reputacion) ? r.reputacion : {}
    const obs = isObject(r.observado) ? r.observado : {}
    results.push({
      serviceId: r.servicio_id,
      name: str(r.nombre),
      description: str(r.descripcion),
      category: str(r.categoria),
      seller: { name: str(v.nombre), domain: str(v.dominio), verified: v.verificado === true },
      minPriceUsd: typeof r.precio_min_usd === 'string' ? r.precio_min_usd : null,
      networks: Array.isArray(r.redes) ? r.redes.filter((x): x is string => typeof x === 'string') : [],
      quality: num(rep.Q),
      reputation: str(rep.estado, 'evidencia_insuficiente'),
      verifiedDelivery: obs.entrega_verificada === true,
      successRate30d: num(obs.tasa_de_exito_30d),
      latencyMsP50: num(obs.latencia_ms_p50),
      details: `${baseUrl}${SEARCH_PATH}/${encodeURIComponent(r.servicio_id)}`,
    })
  }
  const out: FindToolResult = { ok: true, total: body.total, results }
  if (sponsored && Array.isArray(body.patrocinados)) out.sponsored = body.patrocinados
  return out
}

/** find_x402_service. Never throws. */
export async function runFindTool(input: unknown, options: ToolOptions = {}): Promise<FindToolResult> {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
  const p = searchParams(input, options.sponsored === true)
  if (typeof p === 'string') return { ok: false, error: 'invalid_input', message: p }
  const f = options.fetch ?? globalThis.fetch
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const res = await f(`${baseUrl}${SEARCH_PATH}?${p}`, { headers: { accept: 'application/json' }, signal: ctrl.signal })
    if (!res.ok) return { ok: false, error: 'agora402_unreachable', message: `Agora402 answered HTTP ${res.status}.` }
    return readSearchAnswer(await res.json(), baseUrl, options.sponsored === true)
  } catch {
    return { ok: false, error: 'agora402_unreachable', message: 'Agora402 could not be reached.' }
  } finally {
    clearTimeout(t)
  }
}
