// @agora402/check without network: a fake Agora402 (a `fetch` that answers like /v1/conviene-pagar and
// /v1/lista-firmada) and a fake signed list, signed in the moment with a throwaway Ed25519 key. The list
// is built here with node:crypto, independently of the package, so the package's verifier is checked
// against a second implementation (Agora402's own test suite also checks it against the platform's implementation).
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AGORA402_PUBLIC_KEY,
  checkBeforePaying,
  CLIENT_HEADER,
  createChecker,
  DEFAULT_CLIENT,
  PACKAGE_VERSION,
  runCheckTool,
  PaymentBlocked,
  verifyList,
  withPaymentCheck,
  withPaymentCheckAxios,
  type AcceptedKey,
  type Check,
  type GuardOptions,
  type ListRow,
} from '../src/index.ts'

const NOW = new Date('2026-12-06T12:00:00Z')
const T = Math.floor(NOW.getTime() / 1000)
const URL_A = 'https://api.seller.example/v1/quote'
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const PAY_A = '0x1111111111111111111111111111111111111111'
const PAY_B = '0xabababababababababababababababababababab'
const PAY_S = '0x2222222222222222222222222222222222222222'
const KID = 'did:web:agora402.com#llave-1'

// --- the fake 402s -----------------------------------------------------------------------------

const v2 = (amount: string, payTo: string, extra: Record<string, unknown> = {}) => ({
  x402Version: 2,
  resource: { url: URL_A },
  accepts: [{ scheme: 'exact', network: 'eip155:8453', amount, asset: USDC, payTo, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' }, ...extra }],
})
const v1 = (amount: string, payTo: string) => ({
  x402Version: 1,
  error: 'X-PAYMENT header is required',
  accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: amount, resource: URL_A, asset: USDC, payTo, maxTimeoutSeconds: 60 }],
})
const header = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64')

// --- the fake signed list (independent implementation) -------------------------------------------

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url')
function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`
}
const h = (...p: Buffer[]) => createHash('sha256').update(Buffer.concat(p)).digest()
function mth(leaves: Buffer[]): Buffer {
  if (leaves.length === 0) return h(Buffer.alloc(0))
  if (leaves.length === 1) return h(Buffer.of(0), leaves[0]!)
  let k = 1
  while (k * 2 < leaves.length) k *= 2
  return h(Buffer.of(1), mth(leaves.slice(0, k)), mth(leaves.slice(k)))
}
const root = (rows: ListRow[]) => mth(rows.map((r) => h(Buffer.from(canon(r))))).toString('hex')

function newKey(kid = KID) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x
  return { key: { kid, x } as AcceptedKey, privateKey }
}
const KEY = newKey()

const ROWS: ListRow[] = [
  { servicio_id: 'srv_a', url: URL_A, estado: 'activa', fuente: 'sondeo', medicion: 'a'.repeat(64), en: '2026-12-06T06:00:00Z', opciones: [{ red: 'eip155:8453', activo: USDC, monto: '1500', pay_to: PAY_A, scheme: 'exact' }] },
  { servicio_id: 'srv_b', url: 'https://bad.example/x', estado: 'suspendida', fuente: 'ficha', medicion: null, en: null, opciones: [{ red: 'eip155:8453', activo: USDC, monto: '10', pay_to: PAY_A, scheme: 'exact' }] },
  { servicio_id: 'srv_c', url: 'https://sanctioned.example/x', estado: 'activa', fuente: 'ficha', medicion: null, en: null, opciones: [{ red: 'eip155:8453', activo: USDC, monto: '10', pay_to: PAY_S, scheme: 'exact', sancionado: true }] },
]

function signedList(o: { rows?: ListRow[]; issuedAt?: number; validUntil?: number; signer?: ReturnType<typeof newKey>; tamper?: (r: ListRow[]) => void } = {}) {
  const rows = structuredClone(o.rows ?? ROWS)
  const issuedAt = o.issuedAt ?? T - 3600
  const content = { version: 1, esquema: 'agora402/lista-firmada/v1', emisor: 'did:web:agora402.com', issuedAt, validUntil: o.validUntil ?? issuedAt + 86400, filas: rows.length, raiz: root(rows), sanciones: 'consultadas', registro: null }
  const s = o.signer ?? KEY
  const head = b64url(Buffer.from(canon({ alg: 'EdDSA', kid: s.key.kid })))
  const body = b64url(Buffer.from(canon(content)))
  const sig = b64url(sign(null, Buffer.from(`${head}.${body}`), s.privateKey))
  o.tamper?.(rows)
  return { esquema: 'lista-firmada/v1', firmada: true, motivo: null, lista: { format: 'jws', signature: `${head}.${body}.${sig}` }, contenido: content, filas: rows, prueba: null }
}

// --- the fake Agora402 ---------------------------------------------------------------------------

type Handler = (path: string, init: RequestInit | undefined) => Response | Promise<Response>
function fakeAgora402(handler: Handler) {
  const calls: { path: string; body: unknown }[] = []
  const f: typeof fetch = async (input, init) => {
    const u = new URL(String(input))
    calls.push({ path: u.pathname, body: init?.body ? JSON.parse(String(init.body)) : null })
    return handler(u.pathname, init)
  }
  return { fetch: f, calls }
}
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } })
const answer = (conviene: string, motivos: { motivo: string; conviene: string; texto?: string }[] = []) => ({ esquema: 'conviene-pagar/v1', conviene, motivos })
const offline = (fetch: typeof globalThis.fetch, extra: Partial<GuardOptions> = {}): GuardOptions => ({ mode: 'offline', fetch, keys: [KEY.key], now: () => NOW, ...extra })
const listServer = (list: unknown = signedList()) => fakeAgora402((p) => (p === '/v1/lista-firmada' ? json(list) : json({}, 404)))
const codes = (c: Check) => c.reasons.map((r) => r.code)

describe('online: asks Agora402 (/v1/conviene-pagar)', () => {
  it('yes, no and review, mapped from Agora402 and with what was sent', async () => {
    const yes = fakeAgora402(() => json(answer('si')))
    const r = await checkBeforePaying(URL_A, v2('1500', PAY_A), { fetch: yes.fetch })
    expect(r).toMatchObject({ decision: 'yes', reasons: [], mode: 'online', url: URL_A })
    expect(yes.calls).toEqual([{ path: '/v1/conviene-pagar', body: { url: URL_A, requerimiento_402: v2('1500', PAY_A) } }])

    const no = fakeAgora402(() => json(answer('no', [{ motivo: 'destino_distinto', conviene: 'no' }, { motivo: 'precio_subio', conviene: 'revisar' }])))
    const n = await checkBeforePaying(URL_A, header(v2('1500', PAY_B)), { fetch: no.fetch })
    expect(n.decision).toBe('no')
    expect(n.reasons.map((x) => [x.code, x.decision, x.agora402Code])).toEqual([['payee_changed', 'no', 'destino_distinto'], ['price_increased', 'review', 'precio_subio']])
    expect((no.calls[0]!.body as { requerimiento_402: string }).requerimiento_402).toBe(header(v2('1500', PAY_B)))

    const review = fakeAgora402(() => json(answer('revisar', [{ motivo: 'destino_cambio_reciente', conviene: 'revisar' }])))
    expect(codes(await checkBeforePaying(URL_A, v1('1500', PAY_A), { fetch: review.fetch }))).toEqual(['payee_changed_recently'])
  })

  it('an unknown reason keeps its weight; a verdict that disagrees with its reasons goes to the stricter side', async () => {
    const unknown = fakeAgora402(() => json(answer('no', [{ motivo: 'motivo_nuevo', conviene: 'no', texto: 'algo nuevo' }])))
    expect(await checkBeforePaying(URL_A, v2('1', PAY_A), { fetch: unknown.fetch })).toMatchObject({ decision: 'no', reasons: [{ code: 'other', agora402Code: 'motivo_nuevo', message: 'algo nuevo' }] })
    const siWithReason = fakeAgora402(() => json(answer('si', [{ motivo: 'precio_subio', conviene: 'revisar' }])))
    expect((await checkBeforePaying(URL_A, v2('1', PAY_A), { fetch: siWithReason.fetch })).decision).toBe('review')
    const noWithoutReason = fakeAgora402(() => json(answer('no')))
    expect((await checkBeforePaying(URL_A, v2('1', PAY_A), { fetch: noWithoutReason.fetch })).decision).toBe('no')
  })

  it('never yes without an answer: network error, timeout, 5xx, 400, 503 not_live_yet, junk', async () => {
    const cases: [string, typeof fetch, string][] = [
      ['network error', async () => { throw new TypeError('fetch failed') }, 'agora402_unreachable'],
      ['timeout', (_i, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))), 'agora402_unreachable'],
      ['500', async () => json({ error: 'boom' }, 500), 'agora402_unreachable'],
      ['503', async () => json({ error: 'not_live_yet' }, 503), 'agora402_unreachable'],
      ['400', async () => json({ error: 'pedido_invalido' }, 400), 'request_rejected'],
      ['not json', async () => new Response('<html>', { status: 200 }), 'agora402_unreachable'],
      ['no verdict', async () => json({ motivos: [] }), 'agora402_unreachable'],
      ['yes-ish verdict', async () => json({ conviene: 'yes', motivos: [] }), 'agora402_unreachable'],
    ]
    for (const [name, f, code] of cases) {
      const r = await checkBeforePaying(URL_A, v2('1500', PAY_A), { fetch: f, timeoutMs: 20 })
      expect([name, r.decision, codes(r)]).toEqual([name, 'review', [code]])
    }
    // A URL that is not https is not sent at all.
    const never = fakeAgora402(() => json(answer('si')))
    expect(await checkBeforePaying('http://api.seller.example/v1/quote', v2('1', PAY_A), { fetch: never.fetch })).toMatchObject({ decision: 'review' })
    expect(never.calls).toEqual([])
  })
})

describe('offline: the signed list, checked locally', () => {
  it('yes when price and payTo match; the 402 can be v2 (object or header) or v1 (object or text)', async () => {
    const s = listServer()
    const c = createChecker(offline(s.fetch))
    for (const pr of [v2('1500', PAY_A), header(v2('1500', PAY_A)), v1('1500', PAY_A), JSON.stringify(v1('1500', PAY_A)), v2('1500', PAY_A.toUpperCase().replace('0X', '0x'))]) {
      expect(await c.check(URL_A, pr)).toMatchObject({ decision: 'yes', reasons: [], mode: 'offline', details: { servicio_id: 'srv_a' } })
    }
    // Same URL with a trailing slash, a fragment or an uppercase host is the same endpoint.
    expect((await c.check('https://API.seller.example/v1/quote/#x', v2('1500', PAY_A))).decision).toBe('yes')
    // Nothing about the purchase went out: only the list, once.
    expect(s.calls.map((x) => x.path)).toEqual(['/v1/lista-firmada'])
  })

  it('no: payTo changed, payTo sanctioned, service suspended', async () => {
    const c = createChecker(offline(listServer().fetch))
    const changed = await c.check(URL_A, v2('1500', PAY_B))
    expect(changed).toMatchObject({ decision: 'no', reasons: [{ code: 'payee_changed', decision: 'no' }] })
    expect(codes(await c.check('https://sanctioned.example/x', v2('10', PAY_S)))).toEqual(['payee_sanctioned'])
    expect(codes(await c.check('https://bad.example/x', v2('10', PAY_A)))).toEqual(['service_suspended'])
    // A hijacked option cannot hide behind an unknown asset or scheme.
    expect((await c.check(URL_A, v2('1500', PAY_B, { asset: '0x' + '9'.repeat(40), scheme: 'upto' }))).decision).toBe('no')
  })

  it('review: price went up, unknown endpoint, unreadable 402, unknown asset, odd option, bad checksum', async () => {
    const c = createChecker(offline(listServer().fetch))
    expect(codes(await c.check(URL_A, v2('2000', PAY_A)))).toEqual(['price_increased'])
    expect(codes(await c.check('https://nobody.example/x', v2('1', PAY_A)))).toEqual(['unknown_endpoint'])
    expect(codes(await c.check(URL_A, 'not a 402'))).toEqual(['no_payable_options'])
    expect(codes(await c.check(URL_A, { x402Version: 2, accepts: [{ ...v2('1', PAY_A).accepts[0], network: 'eip155:84532' }] }))).toEqual(['no_payable_options'])
    expect(codes(await c.check(URL_A, v2('1500', PAY_A, { asset: '0x' + '9'.repeat(40) })))).toEqual(['no_reference'])
    expect(codes(await c.check(URL_A, v2('1500', PAY_A, { scheme: 'upto' })))).toEqual(['unusual_option'])
    expect(codes(await c.check(URL_A, v2('1500', '0x1111111111111111111111111111111111111111'.replace('0x11', '0xaA'))))).toContain('payee_changed')
    const mixed = '0xAbababababababababababababababababababab'
    const l2 = createChecker(offline(listServer(signedList({ rows: [{ ...ROWS[0]!, opciones: [{ ...ROWS[0]!.opciones[0]!, pay_to: '0xABabababababababababababababababababABab' }] }] })).fetch))
    expect(codes(await l2.check(URL_A, v2('1500', mixed)))).toEqual(['unusual_option'])
    expect((await l2.check(URL_A, v2('1500', mixed.toLowerCase()))).decision).toBe('yes')
  })

  it('invalid signature is rejected: other key, tampered row, tampered payload, unsigned, not a list', async () => {
    const other = signedList({ signer: newKey() })
    const tampered = signedList({ tamper: (r) => void (r[0]!.opciones[0]!.pay_to = PAY_B) })
    const good = signedList()
    const [h0, , s0] = good.lista.signature.split('.')
    const payload = b64url(Buffer.from(JSON.stringify({ ...good.contenido, validUntil: T + 999999 })))
    const forged = { ...good, lista: { format: 'jws', signature: `${h0}.${payload}.${s0}` } }
    const unsigned = { ...good, lista: null, firmada: false }
    for (const [name, list, failure] of [['other key', other, 'bad_signature'], ['tampered row', tampered, 'rows_do_not_match'], ['forged payload', forged, 'bad_signature'], ['unsigned', unsigned, 'unsigned']] as const) {
      expect([name, await verifyList(list, { keys: [KEY.key], now: NOW })]).toMatchObject([name, { ok: false, failure }])
      // And through the checker: the hijacked payTo in the tampered row never becomes a yes.
      const r = await createChecker(offline(listServer(list).fetch)).check(URL_A, v2('1500', PAY_B))
      expect([name, r.decision, codes(r)]).toEqual([name, 'review', ['list_unavailable']])
    }
    // The pinned default key is Agora402's published one; a list signed by anyone else fails with it.
    expect(AGORA402_PUBLIC_KEY).toEqual({ kid: KID, x: 'd8Rv7zfvSu3SAqXszKo4YZtUQzrEcdFoPZcRnbd020k' })
    expect(await verifyList(good, { now: NOW })).toMatchObject({ ok: false, failure: 'bad_signature' })
  })

  it("expired list: yesterday's is rejected on download, and a cached one stops being trusted when it expires", async () => {
    const old = signedList({ issuedAt: T - 25 * 3600 })
    expect(await verifyList(old, { keys: [KEY.key], now: NOW })).toMatchObject({ ok: false, failure: 'expired' })
    expect(codes(await createChecker(offline(listServer(old).fetch)).check(URL_A, v2('1500', PAY_A)))).toEqual(['list_unavailable'])
    expect(await verifyList(signedList({ issuedAt: T + 3600 }), { keys: [KEY.key], now: NOW })).toMatchObject({ ok: false, failure: 'issued_in_the_future' })

    // Verified at noon, valid until 13:00; at 14:00 the server is down: review, not yes.
    let clock = NOW
    let up = true
    const s = fakeAgora402(() => (up ? json(signedList({ issuedAt: T - 23 * 3600 })) : Promise.reject(new TypeError('offline'))))
    const c = createChecker(offline(s.fetch, { now: () => clock }))
    expect((await c.check(URL_A, v2('1500', PAY_A))).decision).toBe('yes')
    up = false
    clock = new Date(NOW.getTime() + 2 * 3600_000)
    expect(codes(await c.check(URL_A, v2('1500', PAY_A)))).toEqual(['list_unavailable'])
    // A list handed in directly that has expired since: list_expired.
    const handed = createChecker(offline(s.fetch, { list: signedList(), now: () => clock }))
    expect((await handed.check(URL_A, v2('1500', PAY_A))).decision).toBe('yes')
    clock = new Date(NOW.getTime() + 30 * 3600_000)
    expect(codes(await handed.check(URL_A, v2('1500', PAY_A)))).toEqual(['list_expired'])
  })

  it('downloads the list once a day, not once per 402, and retries after a failure', async () => {
    let clock = NOW
    let fail = true
    const s = fakeAgora402(() => (fail ? json({}, 502) : json(signedList({ issuedAt: Math.floor(clock.getTime() / 1000) - 60 }))))
    const c = createChecker(offline(s.fetch, { now: () => clock }))
    expect(codes(await c.check(URL_A, v2('1500', PAY_A)))).toEqual(['list_unavailable'])
    expect(codes(await c.check(URL_A, v2('1500', PAY_A)))).toEqual(['list_unavailable'])
    expect(s.calls).toHaveLength(1) // no retry storm
    fail = false
    clock = new Date(clock.getTime() + 61_000)
    await Promise.all([c.check(URL_A, v2('1500', PAY_A)), c.check(URL_A, v2('1500', PAY_A))])
    for (let i = 0; i < 20; i++) expect((await c.check(URL_A, v2('1500', PAY_A))).decision).toBe('yes')
    expect(s.calls).toHaveLength(2)
    clock = new Date(clock.getTime() + 24 * 3600_000)
    expect((await c.check(URL_A, v2('1500', PAY_A))).decision).toBe('yes')
    expect(s.calls).toHaveLength(3)
  })

  it('without network it never says yes, whatever the 402', async () => {
    const down: typeof fetch = async () => { throw new TypeError('fetch failed') }
    for (const mode of ['online', 'offline'] as const) {
      for (const pr of [v2('1500', PAY_A), v1('1500', PAY_A), v2('1', PAY_A), 'garbage', {}]) {
        expect((await createChecker({ mode, fetch: down, keys: [KEY.key], now: () => NOW }).check(URL_A, pr)).decision).toBe('review')
      }
    }
  })
})

describe('guards for x402 clients', () => {
  /** A stand-in for wrapFetchWithPayment: on 402 it "signs" and retries. The guard must stop it before signing. */
  function x402Client(f: typeof fetch) {
    const signed: string[] = []
    const pay: typeof fetch = async (input, init) => {
      const r = await f(input, init)
      if (r.status !== 402) return r
      signed.push(String(input))
      return new Response('paid content', { status: 200 })
    }
    return { pay, signed }
  }
  const seller = (pr: unknown, v = 2): typeof fetch => async () =>
    v === 2 ? new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': header(pr) } }) : new Response(JSON.stringify(pr), { status: 402 })

  it('no: throws PaymentBlocked before the client signs; yes: the client pays as usual', async () => {
    const opts = offline(listServer().fetch)
    const bad = x402Client(withPaymentCheck(seller(v2('1500', PAY_B)), opts))
    const e = await bad.pay(URL_A).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(PaymentBlocked)
    expect((e as PaymentBlocked).check.reasons[0]!.code).toBe('payee_changed')
    expect(bad.signed).toEqual([])
    const good = x402Client(withPaymentCheck(seller(v2('1500', PAY_A)), opts))
    expect(await (await good.pay(URL_A)).text()).toBe('paid content')
    expect(good.signed).toEqual([URL_A])
  })

  it('review passes and is reported (or blocks with blockOnReview); the body stays readable; non-402 is untouched', async () => {
    const s = listServer()
    const seen: string[] = []
    const g = withPaymentCheck(seller(v1('2000', PAY_A), 1), offline(s.fetch, { onReview: (c) => void seen.push(...codes(c)) }))
    const r = await g(new Request(URL_A))
    expect(r.status).toBe(402)
    expect(await r.json()).toMatchObject({ x402Version: 1 })
    expect(seen).toEqual(['price_increased'])
    await expect(withPaymentCheck(seller(v1('2000', PAY_A), 1), offline(s.fetch, { blockOnReview: true }))(URL_A)).rejects.toBeInstanceOf(PaymentBlocked)
    const plain = fakeAgora402(() => json(answer('si')))
    const ok = await withPaymentCheck(async () => new Response('hello'), { fetch: plain.fetch })(new URL(URL_A))
    expect(await ok.text()).toBe('hello')
    expect(plain.calls).toEqual([])
  })

  it('axios: checked before the x402 interceptor, which never sees a blocked 402', async () => {
    // A minimal axios: response interceptors run in the order they were added (as axios does).
    const handlers: ((e: unknown) => unknown)[] = []
    const instance = {
      defaults: { baseURL: 'https://api.seller.example' },
      interceptors: { response: { use: (_ok: unknown, bad?: ((e: unknown) => unknown) | null) => handlers.push(bad!) } },
      getUri: (cfg: { url: string }) => `https://api.seller.example${cfg.url}`,
    }
    const signed: unknown[] = []
    withPaymentCheckAxios(instance, offline(listServer().fetch))
    instance.interceptors.response.use(null, async (e: unknown) => {
      const err = e as { response?: { status: number } }
      if (err.response?.status !== 402) throw e
      signed.push(e)
      return { status: 200, data: 'paid' }
    })
    const run = async (data: unknown, headers: Record<string, string> = {}) => {
      let p: Promise<unknown> = Promise.reject({ response: { status: 402, headers, data }, config: { url: '/v1/quote' } })
      for (const h of handlers) p = p.then(undefined, h)
      return p
    }
    await expect(run({}, { 'payment-required': header(v2('1500', PAY_B)) })).rejects.toBeInstanceOf(PaymentBlocked)
    expect(signed).toEqual([])
    expect(await run(v1('1500', PAY_A))).toEqual({ status: 200, data: 'paid' })
    expect(signed).toHaveLength(1)
  })
})

describe('if Agora402 ever answers 402 or 429', () => {
  // A fake Agora402 that limits the online check but still serves the signed list.
  const limited = (status: 402 | 429, extra: Record<string, string> = {}) =>
    fakeAgora402((p) => (p === '/v1/lista-firmada' ? json(signedList()) : new Response(JSON.stringify({ error: 'x' }), { status, headers: { 'content-type': 'application/json', ...extra } })))

  it('falls back to the signed list and says why, for 402 and for 429', async () => {
    for (const status of [402, 429] as const) {
      const s = limited(status, { 'retry-after': '120' })
      const c = createChecker({ fetch: s.fetch, keys: [KEY.key], now: () => NOW })
      const ok = await c.check(URL_A, v2('1500', PAY_A))
      expect(ok).toMatchObject({ decision: 'yes', mode: 'offline', fallback: { status, reason: status === 402 ? 'payment_required' : 'rate_limited', retryAfter: 120 } })
      // The list still blocks what it should block.
      expect((await c.check(URL_A, v2('1500', PAY_B))).decision).toBe('no')
      expect(s.calls.map((x) => x.path)).toContain('/v1/lista-firmada')
    }
  })

  it('never yes when the list is not usable either', async () => {
    const s = fakeAgora402(() => json({ error: 'x' }, 402))
    const r = await createChecker({ fetch: s.fetch, keys: [KEY.key], now: () => NOW }).check(URL_A, v2('1500', PAY_A))
    expect(r).toMatchObject({ decision: 'review', mode: 'offline', reasons: [{ code: 'list_unavailable' }], fallback: { status: 402 } })
  })

  it('with paidFetch, a 402 is retried once through it; if that fails too, the list answers', async () => {
    const plain = limited(402)
    const paid = fakeAgora402(() => json(answer('si')))
    const r = await createChecker({ fetch: plain.fetch, paidFetch: paid.fetch, keys: [KEY.key], now: () => NOW }).check(URL_A, v2('1500', PAY_A))
    expect(r).toMatchObject({ decision: 'yes', mode: 'online' })
    expect(r.fallback).toBeUndefined()
    expect(paid.calls).toHaveLength(1)
    const broke = fakeAgora402(() => json({ error: 'x' }, 402))
    const r2 = await createChecker({ fetch: plain.fetch, paidFetch: broke.fetch, keys: [KEY.key], now: () => NOW }).check(URL_A, v2('1500', PAY_A))
    expect(r2).toMatchObject({ decision: 'yes', mode: 'offline', fallback: { reason: 'payment_required' } })
    // A 429 is never paid.
    const rl = limited(429)
    const never = fakeAgora402(() => json(answer('si')))
    await createChecker({ fetch: rl.fetch, paidFetch: never.fetch, keys: [KEY.key], now: () => NOW }).check(URL_A, v2('1500', PAY_A))
    expect(never.calls).toEqual([])
  })

  it('the tool result carries the reason; other errors are still review', async () => {
    const s = limited(429)
    const t = await runCheckTool({ url: URL_A, paymentRequired: v2('1500', PAY_A) }, { fetch: s.fetch, keys: [KEY.key], now: () => NOW })
    expect(t).toMatchObject({ decision: 'yes', mode: 'offline' })
    expect(t.fallback).toMatch(/signed list/)
    const r = await checkBeforePaying(URL_A, v2('1500', PAY_A), { fetch: async () => json({}, 503) })
    expect(r.fallback).toBeUndefined()
    expect(r.decision).toBe('review')
  })

  it('declares the client by name only, and the version matches package.json', async () => {
    const seen: (string | null)[] = []
    const f: typeof fetch = async (_i, init) => {
      seen.push(new Headers(init?.headers).get(CLIENT_HEADER))
      return json(answer('si'))
    }
    await createChecker({ fetch: f }).check(URL_A, v2('1500', PAY_A))
    await createChecker({ fetch: f, client: 'My-Wallet/2.1' }).check(URL_A, v2('1500', PAY_A))
    await createChecker({ fetch: f, client: 'not a name; drop table' }).check(URL_A, v2('1500', PAY_A))
    expect(seen).toEqual([DEFAULT_CLIENT, 'my-wallet/2.1', DEFAULT_CLIENT])
    const pj = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(PACKAGE_VERSION).toBe(pj.version)
  })
})
