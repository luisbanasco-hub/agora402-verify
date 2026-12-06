// The signed list (`lista-firmada/v1`): every endpoint Agora402 measured, with its last measured
// price and payTo, signed by Agora402 and valid for 24 hours. The agent downloads it once a day and
// checks each 402 against it locally: neither the URL nor the 402 leaves the agent's process.
//
// Verification, without network and with Web Crypto only:
//   1. the envelope is a compact JWS (`{format:"jws", signature}`, the shape of x402 signed receipts),
//      `alg: EdDSA`, with a `kid` among the accepted keys, and the Ed25519 signature verifies;
//   2. the signed content is a `agora402/lista-firmada/v1` from the key's issuer, not expired and not
//      issued in the future;
//   3. every row, written as a canonical line (sorted keys, no spaces), hashed with SHA-256, gives the
//      signed RFC 9162 Merkle root, and the row count matches.
// The Bitcoin anchoring of that root (`prueba`) is not checked here: today the list is not anchored in a public log (https://agora402.com/verify#signed-list).

/** Agora402's published signing key (https://agora402.com/.well-known/agora402/llave.json and did.json). It signs; it controls no wallet. */
export const AGORA402_PUBLIC_KEY = { kid: 'did:web:agora402.com#llave-1', x: 'd8Rv7zfvSu3SAqXszKo4YZtUQzrEcdFoPZcRnbd020k' } as const

export interface AcceptedKey {
  /** `did:web:<domain>#<fragment>` */
  kid: string
  /** Ed25519 public key, base64url without padding (32 bytes). */
  x: string
}

export const LIST_SCHEMA = 'agora402/lista-firmada/v1'
/** Clock skew tolerated on `issuedAt`. */
export const CLOCK_SKEW_S = 5 * 60

export interface ListOption {
  red: string
  activo: string
  monto: string
  pay_to: string
  scheme: string
  sancionado?: true
}

export interface ListRow {
  servicio_id: string
  url: string
  estado: string
  fuente: 'sondeo' | 'ficha'
  medicion: string | null
  en: string | null
  opciones: ListOption[]
}

export interface ListContent {
  version: 1
  esquema: typeof LIST_SCHEMA
  emisor: string
  issuedAt: number
  validUntil: number
  filas: number
  raiz: string
  sanciones: 'consultadas' | 'sin_lista'
  registro: { evento: number; hash: string } | null
}

export interface VerifiedList {
  content: ListContent
  rows: readonly ListRow[]
}

export type ListFailure =
  | 'malformed'
  | 'unsigned'
  | 'algorithm_not_allowed'
  | 'unknown_key'
  | 'bad_signature'
  | 'not_a_list'
  | 'expired'
  | 'issued_in_the_future'
  | 'rows_do_not_match'

export type ListResult = ({ ok: true } & VerifiedList) | { ok: false; failure: ListFailure; detail: string }

const utf8 = new TextEncoder()
const fromUtf8 = new TextDecoder('utf-8', { fatal: true })
const HEX64 = /^[0-9a-f]{64}$/
const INT = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('@agora402/check needs Web Crypto (globalThis.crypto.subtle): Node 20+, Deno, Bun, browsers and edge runtimes have it')
  return s
}

export function fromBase64url(t: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(t)) throw new Error('invalid base64url')
  const b = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (t.length % 4)) % 4))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** The canonical line of a value: sorted keys (UTF-16 code order), no spaces, integers only. Same as Agora402's sondeo and registry. */
export function canonicalLine(v: unknown): string {
  if (v === null) return 'null'
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v)
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error(`canonical line: integers only, got ${v}`)
    return String(v)
  }
  if (Array.isArray(v)) return `[${v.map(canonicalLine).join(',')}]`
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalLine(o[k])}`).join(',')}}`
  }
  throw new Error(`canonical line: unsupported type ${typeof v}`)
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest('SHA-256', bytes as BufferSource))
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const r = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) {
    r.set(p, i)
    i += p.length
  }
  return r
}

/** RFC 9162 §2.1 Merkle tree hash: leaf = SHA-256(0x00 || h), node = SHA-256(0x01 || left || right). */
async function mth(leaves: readonly Uint8Array[]): Promise<Uint8Array> {
  if (leaves.length === 0) return sha256(new Uint8Array(0))
  if (leaves.length === 1) return sha256(concat(Uint8Array.of(0), leaves[0]!))
  let k = 1
  while (k * 2 < leaves.length) k *= 2
  const [left, right] = await Promise.all([mth(leaves.slice(0, k)), mth(leaves.slice(k))])
  return sha256(concat(Uint8Array.of(1), left, right))
}

/** The Merkle root (hex) of the rows, in order: what the signature covers. */
export async function rowsRoot(rows: readonly ListRow[]): Promise<string> {
  const hashes = await Promise.all(rows.map((r) => sha256(utf8.encode(canonicalLine(r)))))
  return toHex(await mth(hashes))
}

function isContent(c: Record<string, unknown>): c is Record<string, unknown> & ListContent {
  const r = c.registro as { evento?: unknown; hash?: unknown } | null | undefined
  return (
    c.version === 1 && c.esquema === LIST_SCHEMA && typeof c.emisor === 'string' && INT(c.issuedAt) && INT(c.validUntil) && INT(c.filas) &&
    typeof c.raiz === 'string' && HEX64.test(c.raiz) && (c.sanciones === 'consultadas' || c.sanciones === 'sin_lista') &&
    (r === null || (isObject(r) && INT(r.evento) && typeof r.hash === 'string' && HEX64.test(r.hash)))
  )
}

function isRow(x: unknown): x is ListRow {
  if (!isObject(x)) return false
  return (
    typeof x.servicio_id === 'string' && typeof x.url === 'string' && typeof x.estado === 'string' && (x.fuente === 'sondeo' || x.fuente === 'ficha') &&
    (x.medicion === null || (typeof x.medicion === 'string' && HEX64.test(x.medicion))) && (x.en === null || typeof x.en === 'string') &&
    Array.isArray(x.opciones) &&
    x.opciones.every((o: unknown) => isObject(o) && ['red', 'activo', 'monto', 'pay_to', 'scheme'].every((k) => typeof o[k] === 'string') && (o.sancionado === undefined || o.sancionado === true))
  )
}

type JwsResult = { ok: true; kid: string; payload: Record<string, unknown> } | { ok: false; failure: ListFailure; detail: string }

/** Checks a `{format:"jws", signature}` envelope: shape, EdDSA, accepted `kid`, Ed25519 signature. */
export async function verifyJws(envelope: unknown, keys: readonly AcceptedKey[]): Promise<JwsResult> {
  const bad = (detail: string): JwsResult => ({ ok: false, failure: 'malformed', detail })
  if (!isObject(envelope) || envelope.format !== 'jws' || typeof envelope.signature !== 'string') return bad('not a {format:"jws", signature} envelope')
  const parts = envelope.signature.split('.')
  if (parts.length !== 3) return bad('not a compact JWS')
  let header: unknown
  let payload: unknown
  let signature: Uint8Array
  try {
    header = JSON.parse(fromUtf8.decode(fromBase64url(parts[0]!)))
    payload = JSON.parse(fromUtf8.decode(fromBase64url(parts[1]!)))
    signature = fromBase64url(parts[2]!)
  } catch {
    return bad('unreadable header, payload or signature')
  }
  if (!isObject(header) || !isObject(payload)) return bad('header or payload is not an object')
  if (header.alg !== 'EdDSA') return { ok: false, failure: 'algorithm_not_allowed', detail: `alg ${String(header.alg)}; only EdDSA` }
  const key = keys.find((k) => k.kid === header.kid)
  if (!key) return { ok: false, failure: 'unknown_key', detail: `kid ${String(header.kid)} is not an accepted key` }
  let valid = false
  try {
    const pub = await subtle().importKey('raw', fromBase64url(key.x) as BufferSource, { name: 'Ed25519' }, false, ['verify'])
    valid = await subtle().verify({ name: 'Ed25519' }, pub, signature as BufferSource, utf8.encode(`${parts[0]}.${parts[1]}`) as BufferSource)
  } catch {
    valid = false
  }
  if (!valid) return { ok: false, failure: 'bad_signature', detail: 'the Ed25519 signature does not verify with that key' }
  return { ok: true, kid: key.kid, payload }
}

export interface VerifyListOptions {
  /** Keys accepted for the signature. Default: Agora402's published key, pinned in this package. */
  keys?: readonly AcceptedKey[]
  now?: Date
}

/** Verifies a `GET /v1/lista-firmada` response (or `{lista, filas}`), offline. */
export async function verifyList(response: unknown, o: VerifyListOptions = {}): Promise<ListResult> {
  if (!isObject(response)) return { ok: false, failure: 'malformed', detail: 'the list is not an object' }
  if (response.lista === null || response.lista === undefined) return { ok: false, failure: 'unsigned', detail: 'the list came without a signature' }
  const j = await verifyJws(response.lista, o.keys ?? [AGORA402_PUBLIC_KEY])
  if (!j.ok) return j
  const c = j.payload
  if (!isContent(c)) return { ok: false, failure: 'not_a_list', detail: `the payload is not a ${LIST_SCHEMA}` }
  if (!j.kid.startsWith(`${c.emisor}#`)) return { ok: false, failure: 'unknown_key', detail: `key ${j.kid} is not from issuer ${c.emisor}` }
  const now = Math.floor((o.now ?? new Date()).getTime() / 1000)
  if (now > c.validUntil) return { ok: false, failure: 'expired', detail: `expired at ${new Date(c.validUntil * 1000).toISOString()}` }
  if (c.issuedAt > now + CLOCK_SKEW_S) return { ok: false, failure: 'issued_in_the_future', detail: `issuedAt ${c.issuedAt} > now ${now}` }
  const rows = response.filas
  if (!Array.isArray(rows) || !rows.every(isRow)) return { ok: false, failure: 'rows_do_not_match', detail: 'rows missing or malformed' }
  let root: string
  try {
    root = await rowsRoot(rows)
  } catch {
    return { ok: false, failure: 'rows_do_not_match', detail: 'a row is not canonical' }
  }
  if (rows.length !== c.filas || root !== c.raiz) return { ok: false, failure: 'rows_do_not_match', detail: 'the rows do not give the signed root' }
  return { ok: true, content: c, rows }
}
