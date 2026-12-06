// Reads an x402 402: v2 travels in the PAYMENT-REQUIRED header (base64 of JSON), v1 in the body.
//
// It only reads. Nothing here builds, signs or sends a payment, and nothing needs a wallet.
// It is deliberately wider than a wallet: every option a client could pay is compared (payTo on any
// mainnet network), so a hijacked option cannot hide behind an asset the package does not know.

export interface PaymentOption {
  /** CAIP-2 (`eip155:8453`); x402 v1 aliases (`base`) are resolved. */
  network: string
  scheme: string
  /** The asset as Agora402 lists it: the contract (EVM, Solana), `XRP`, or the issuer of an XRPL IOU. */
  asset: string
  /** Minimum units (or units for an XRPL IOU), as the 402 wrote it. */
  amount: string
  payTo: string
  /**
   * `false` if the option is something Agora402 does not list as payable: a scheme other than `exact`,
   * a zero amount, a non-positive timeout, a payment flow other than authorization/upfront, or odd
   * XRPL parameters. Such an option is still compared (its payTo can block), but it is never a plain `yes`.
   */
  standard: boolean
}

export type ReadResult = { ok: true; version: 1 | 2; options: PaymentOption[] } | { ok: false }

/** x402 v1 network aliases (only valid inside a v1 402). Testnets map so they can be skipped. */
const V1_ALIASES: Readonly<Record<string, string>> = {
  base: 'eip155:8453',
  polygon: 'eip155:137',
  solana: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
  'base-sepolia': 'eip155:84532',
  'polygon-amoy': 'eip155:80002',
  'solana-devnet': 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  'avalanche-fuji': 'eip155:43113',
  'sei-testnet': 'eip155:1328',
}

/** Test networks: a payment there proves nothing and is never compared. */
export const TESTNETS: ReadonlySet<string> = new Set([
  'eip155:84532',
  'eip155:11155111',
  'eip155:80002',
  'eip155:421614',
  'eip155:11155420',
  'eip155:43113',
  'eip155:1328',
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
  'solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z',
  'xrpl:1',
  'xrpl:2',
])

const CAIP2 = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/
/** A real 402 header is a few KB; anything this big is not one. */
export const MAX_PAYMENT_REQUIRED = 65_536

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

function decodeBase64Json(text: string): unknown {
  if (!BASE64.test(text)) return undefined
  const n = text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (n.length % 4 === 1) return undefined
  try {
    const bin = atob(n + '='.repeat((4 - (n.length % 4)) % 4))
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
  } catch {
    return undefined
  }
}

/** The 402 as JSON, from an object, its JSON text, or the PAYMENT-REQUIRED header value. */
function toJson(x: unknown): Record<string, unknown> | null {
  if (isObject(x)) return x
  if (typeof x !== 'string') return null
  const t = x.trim()
  if (t.length === 0 || t.length > MAX_PAYMENT_REQUIRED) return null
  if (t.startsWith('{')) {
    try {
      const j: unknown = JSON.parse(t)
      return isObject(j) ? j : null
    } catch {
      return null
    }
  }
  const j = decodeBase64Json(t)
  return isObject(j) ? j : null
}

function assetOf(network: string, e: Record<string, unknown>, asset: string): string {
  if (!network.startsWith('xrpl:') || asset === 'XRP') return asset
  const extra = e.extra
  return isObject(extra) && typeof extra.issuer === 'string' ? extra.issuer : asset
}

/**
 * The payment options of a 402. `paymentRequired` is what the agent has: the JSON object (v1 or v2),
 * its text, or the value of the PAYMENT-REQUIRED header. Testnet options are left out.
 */
export function readPaymentRequired(paymentRequired: unknown): ReadResult {
  const j = toJson(paymentRequired)
  if (!j) return { ok: false }
  const version = j.x402Version
  if ((version !== 1 && version !== 2) || !Array.isArray(j.accepts)) return { ok: false }
  const options: PaymentOption[] = []
  for (const e of j.accepts as unknown[]) {
    if (!isObject(e)) continue
    const amount = e.amount !== undefined ? e.amount : e.maxAmountRequired // as JSON would read it: an undefined field is absent
    const { scheme, asset, payTo } = e
    let network = e.network
    if (typeof scheme !== 'string' || typeof network !== 'string' || typeof asset !== 'string' || typeof payTo !== 'string' || typeof amount !== 'string') continue
    if (version === 1 && V1_ALIASES[network] !== undefined) network = V1_ALIASES[network]
    if (typeof network !== 'string' || !CAIP2.test(network) || TESTNETS.has(network)) continue
    options.push({ network, scheme: scheme.toLowerCase(), asset: assetOf(network, e, asset), amount, payTo, standard: isStandard(e, network, version, scheme, amount) })
  }
  return { ok: true, version, options }
}

/** What Agora402's x402 reader accepts as a payable option, besides network, asset and payTo. */
function isStandard(e: Record<string, unknown>, network: string, version: 1 | 2, scheme: string, amount: string): boolean {
  if (scheme.toLowerCase() !== 'exact') return false
  if (/^0*(\.0*)?$/.test(amount)) return false
  const timeout = e.maxTimeoutSeconds
  if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout <= 0)) return false
  if (e.extra !== undefined && e.extra !== null && !isObject(e.extra)) return false
  const extra = isObject(e.extra) ? e.extra : {}
  if (extra.paymentFlow !== undefined && extra.paymentFlow !== 'authorization' && extra.paymentFlow !== 'upfront') return false
  if (network.startsWith('xrpl:')) {
    if (version !== 2) return false
    if (extra.areFeesSponsored !== undefined && extra.areFeesSponsored !== false) return false
    if (extra.assetTransferMethod !== undefined && extra.assetTransferMethod !== 'sequence') return false
    const tag = extra.destinationTag
    if (tag !== undefined && (typeof tag !== 'number' || !Number.isInteger(tag) || tag < 0 || tag > 0xffffffff)) return false
  }
  return true
}

/** Same address: EVM addresses compare without case (checksum is only presentation); the rest, exactly. */
export function sameAddress(network: string, a: string, b: string): boolean {
  return network.startsWith('eip155:') ? a.toLowerCase() === b.toLowerCase() : a === b
}

const AMOUNT = /^[0-9]+(\.[0-9]+)?$/

/** Compares two non-negative decimal strings exactly. `null` if either is not one. */
export function compareAmounts(a: string, b: string): number | null {
  if (!AMOUNT.test(a) || !AMOUNT.test(b)) return null
  const [ai = '', af = ''] = a.split('.')
  const [bi = '', bf = ''] = b.split('.')
  const width = Math.max(af.length, bf.length)
  const x = BigInt((ai + af.padEnd(width, '0')).replace(/^0+(?=.)/, ''))
  const y = BigInt((bi + bf.padEnd(width, '0')).replace(/^0+(?=.)/, ''))
  return x === y ? 0 : x > y ? 1 : -1
}

/** The 402 a `Response` carries: the PAYMENT-REQUIRED header (v2) or a copy of the body (v1). The response stays intact. */
export async function paymentRequiredOf(res: Response): Promise<string> {
  const header = res.headers.get('payment-required')
  if (header) return header
  return res.clone().text()
}
