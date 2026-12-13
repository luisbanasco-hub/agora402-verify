#!/usr/bin/env node
// Reclassifies the captures of this directory under the population-key rules discussed in x402 PR #4563
// and compares the result with expected.json. Node built-ins only, no network.
//   node check.mjs
// It also checks what ties each capture to the sealed run: the stored object against its SHA-256, the
// history line that names it, and the line's RFC 9162 inclusion path up to the run's Merkle root. The
// Bitcoin timestamp of the closing line is checked by verify-seal.mjs. check.py is the same program in
// Python and prints the same text. The rules are written out in README.md.
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve as join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const URL_PARTS = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/s
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const lower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

// ---- reading the document --------------------------------------------------------------------------

function asObject(text) {
  try {
    const value = JSON.parse(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** The challenge document and where it was read: PAYMENT-REQUIRED first, the body only without it. */
function readDocument(stored) {
  const header = stored.payment_required
  const body = stored.cuerpo
  if (typeof header === 'string' && header && header.length % 4 === 0 && BASE64.test(header)) {
    const raw = Buffer.from(header, 'base64')
    let doc = null
    try {
      doc = asObject(utf8.decode(raw))
    } catch {
      doc = null
    }
    if (doc !== null) return { doc, source: 'header', raw }
  }
  if (typeof body === 'string' && body) {
    const doc = asObject(body)
    if (doc !== null) return { doc, source: 'body', raw: body }
  }
  return { doc: null, source: 'none', raw: null }
}

const versionOf = (doc) => (doc.x402Version === 1 || doc.x402Version === 2 ? doc.x402Version : null)

/** The URL the challenge names, or the reason it names none. */
function namedUrl(doc) {
  const version = versionOf(doc)
  if (version === null) return [null, 'no_version']
  if (version === 2) {
    const resource = doc.resource
    if (isObject(resource) && typeof resource.url === 'string' && resource.url) return [resource.url, null]
    return [null, 'v2_no_resource_url']
  }
  for (const option of Array.isArray(doc.accepts) ? doc.accepts : []) {
    if (isObject(option) && typeof option.resource === 'string' && option.resource) return [option.resource, null]
  }
  return [null, 'v1_no_accepts_resource']
}

// ---- comparing the two URLs ------------------------------------------------------------------------

/** [scheme, host, path, query] with the only normalizations of the method, or null. */
function splitUrl(url) {
  const m = URL_PARTS.exec(url)
  if (!m) return null
  const scheme = lower(m[1])
  let host = lower(m[2])
  if ((scheme !== 'http' && scheme !== 'https') || host.includes('@')) return null
  if (scheme === 'https' && host.endsWith(':443')) host = host.slice(0, -4)
  if (scheme === 'http' && host.endsWith(':80')) host = host.slice(0, -3)
  if (!host) return null
  const path = m[3].endsWith('/') ? m[3].slice(0, -1) : m[3]
  return [scheme, host, path, m[4] || '']
}

/** A value starting with one slash is relative to the origin that answered, which is the one requested. */
function resolveNamed(named, request) {
  if (named.startsWith('/') && !named.startsWith('//')) return splitUrl(`${request[0]}://${request[1]}${named}`)
  return splitUrl(named)
}

function compare(requestUrl, named) {
  const request = splitUrl(requestUrl)
  if (request === null) return ['not_measured', 'request_url_unreadable']
  const target = resolveNamed(named, request)
  if (target === null) return ['not_measured', 'named_url_unreadable']
  if (target[1] !== request[1]) return ['other_host', null]
  if (target[2] !== request[2]) return ['other_path', null]
  if (target[0] !== request[0]) return ['other_scheme', null]
  if (request[3] && target[3] !== request[3]) return ['other_query', null] // the query counts only when the listed endpoint declares one
  return ['identical', null]
}

function classify(requestUrl, stored) {
  const { doc, source, raw } = readDocument(stored)
  const out = { source, x402_version: null, named_url: null, doc, raw }
  if (doc === null) return { ...out, comparison: 'not_measured', reason: 'no_document' }
  out.x402_version = versionOf(doc)
  const [named, why] = namedUrl(doc)
  if (named === null) return { ...out, comparison: 'not_measured', reason: why }
  const [comparison, reason] = compare(requestUrl, named)
  return { ...out, named_url: named, comparison, reason }
}

// ---- the document witness --------------------------------------------------------------------------

const omit = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key))

/** The document with the member that names the URL left out. */
function withoutUrl(doc) {
  const out = { ...doc }
  if (isObject(out.resource)) out.resource = omit(out.resource, 'url')
  if (versionOf(doc) === 1 && Array.isArray(out.accepts)) out.accepts = out.accepts.map((o) => (isObject(o) ? omit(o, 'resource') : o))
  return out
}

/** Same JSON value: same members in the same order, numbers by value (IEEE doubles, like check.py). */
function sameJson(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => sameJson(x, b[i]))
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && sameJson(a[k], b[k]))
}

const payTo = (doc) => (Array.isArray(doc.accepts) ? doc.accepts : []).map((o) => (isObject(o) && o.payTo !== undefined ? o.payTo : null))

function pair(a, b) {
  const samePlace = a.source === b.source
  const sameBytes = samePlace && (a.source === 'header' ? a.raw.equals(b.raw) : a.raw === b.raw)
  return {
    decoded_bytes: sameBytes ? 'identical' : 'different',
    document_minus_url: samePlace && sameJson(withoutUrl(a.doc), withoutUrl(b.doc)) ? 'equal' : 'different',
    pay_to: sameJson(payTo(a.doc), payTo(b.doc)) ? 'equal' : 'different',
  }
}

/** The capture of the sample that requested, with the same method, the URL this challenge names. */
function canonicalCall(capture, sample, results) {
  const target = resolveNamed(results[capture.id].named_url, splitUrl(capture.url))
  for (const other of sample) {
    const u = splitUrl(other.url)
    if (other.id !== capture.id && other.request_method === capture.request_method && u[0] === target[0] && u[1] === target[1] && u[2] === target[2]) return other.id
  }
  return null
}

/** The ladder: identical, alias, mismatch, or what keeps the pair undecided. */
function decide(capture, sample, results) {
  const r = results[capture.id]
  const out = { source: r.source, x402_version: r.x402_version, named_url: r.named_url, comparison: r.comparison }
  if (r.comparison === 'not_measured') return { ...out, verdict: 'not_measured', reason: r.reason }
  if (r.comparison === 'identical') return { ...out, verdict: 'identical', reason: null }
  if (r.comparison === 'other_scheme' || r.comparison === 'other_query') return { ...out, verdict: 'alias', reason: 'id_witness' } // same host and path: a second spelling of the same id
  if (r.comparison === 'other_host') return { ...out, verdict: 'not_decided', reason: 'forwarded_or_mismatch_needs_listing' }
  const call = canonicalCall(capture, sample, results)
  if (call === null) return { ...out, verdict: 'not_decided', reason: 'canonical_call_not_in_sample' }
  const p = pair(r, results[call])
  const passed = p.document_minus_url === 'equal' && p.pay_to === 'equal'
  return { ...out, verdict: passed ? 'alias' : 'mismatch', reason: passed ? 'document_witness' : 'witnesses_fail', canonical_call: call, document_minus_url: p.document_minus_url, pay_to: p.pay_to }
}

// ---- what ties a capture to the sealed run ---------------------------------------------------------

const sha256 = (...parts) => {
  const h = createHash('sha256')
  for (const p of parts) h.update(p)
  return h.digest()
}

/** RFC 9162 section 2.1.3.2; the leaf is SHA-256(0x00 || SHA-256(line)). */
function rootFromPath(lineHash, index, size, path) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= size) return null
  let fn = index
  let sn = size - 1
  let r = sha256(Buffer.from([0]), Buffer.from(lineHash, 'hex'))
  for (const p of path.map((h) => Buffer.from(h, 'hex'))) {
    if (sn === 0) return null
    if (fn % 2 === 1 || fn === sn) {
      r = sha256(Buffer.from([1]), p, r)
      while (fn % 2 === 0 && fn !== 0) {
        fn = Math.floor(fn / 2)
        sn = Math.floor(sn / 2)
      }
    } else r = sha256(Buffer.from([1]), r, p)
    fn = Math.floor(fn / 2)
    sn = Math.floor(sn / 2)
  }
  return sn === 0 ? r.toString('hex') : null
}

function checkPins(sample, proofs, errors) {
  const text = (name) => readFileSync(join(HERE, name), 'utf8')
  const lines = text('seal/lines.jsonl').split('\n').filter(Boolean)
  const closingText = text('seal/closing-line.json').replace(/\n+$/, '')
  const closing = JSON.parse(closingText)
  if (!(closing.tipo === 'cierre' && closing.corrida === proofs.run && closing.raiz === proofs.merkle_root && closing.mediciones === proofs.tree_size && sha256(closingText).toString('hex') === proofs.closing_line_sha256)) {
    errors.push('closing line: not the closing of the run with this root')
  }
  if (!(lines.length === proofs.lines.length && lines.length === sample.length)) {
    errors.push('seal: one history line and one proof per capture')
    return [0, 0, {}]
  }
  const objects = {}
  let pinned = 0
  let included = 0
  sample.forEach((capture, i) => {
    const line = lines[i]
    const proof = proofs.lines[i]
    const data = readFileSync(join(HERE, 'objects', `${capture.object_sha256}.json`))
    objects[capture.id] = JSON.parse(data.toString('utf8'))
    const row = JSON.parse(line)
    const ok = sha256(data).toString('hex') === capture.object_sha256 && row.crudo_sha256 === capture.object_sha256 && proof.id === capture.id &&
      row.tipo === 'medicion' && row.corrida === proofs.run && row.url === capture.url && (row.metodo || 'GET') === capture.request_method &&
      row.codigo_http === 402 && objects[capture.id].codigo_http === 402
    const inside = sha256(line).toString('hex') === proof.line_sha256 && rootFromPath(proof.line_sha256, proof.leaf_index, proofs.tree_size, proof.audit_path) === proofs.merkle_root
    if (ok) pinned += 1
    else errors.push(`${capture.id}: stored object, sha256 and history line do not agree`)
    if (inside) included += 1
    else errors.push(`${capture.id}: inclusion path does not reach the root`)
  })
  return [pinned, included, objects]
}

// ---- the report ------------------------------------------------------------------------------------

/** Equality of two flat result objects, whatever the order of their members. */
const sameMembers = (a, b) => isObject(a) && isObject(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k])

function main() {
  const load = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'))
  const sample = load('sample.json')
  const expected = load('expected.json')
  const vectors = load('rule-vectors.json').vectors
  const proofs = load('seal/proofs.json')
  const errors = []
  const out = []
  const [pinned, included, objects] = checkPins(sample, proofs, errors)
  const n = sample.length
  out.push(`x402 population key: ${n} captures of run ${proofs.run}`)
  out.push(`pins: ${pinned}/${n} stored objects match their sha256 and their history line; ${included}/${n} lines reach Merkle root ${proofs.merkle_root.slice(0, 8)}… of ${proofs.tree_size} leaves; closing line ${proofs.closing_line_sha256.slice(0, 8)}…`)
  if (Object.keys(objects).length !== n) {
    console.log([...out, ...errors.map((e) => `✗ ${e}`), 'FAILED'].join('\n'))
    return 1
  }

  const results = Object.fromEntries(sample.map((c) => [c.id, classify(c.url, objects[c.id])]))
  out.push('captures:')
  let asExpected = 0
  for (const capture of sample) {
    const got = decide(capture, sample, results)
    let detail = got.reason || ''
    if ('canonical_call' in got) detail += `: ${got.canonical_call}`
    const version = got.x402_version ? `v${got.x402_version}` : 'v-'
    out.push(`  ${capture.id.padEnd(31)}${`${got.source} ${version}`.padEnd(11)}${got.comparison.padEnd(14)}${got.verdict}${detail ? ` (${detail})` : ''}`)
    if (sameMembers(got, expected.captures[capture.id])) asExpected += 1
    else errors.push(`${capture.id}: computed ${JSON.stringify(got)}`)
  }
  out.push('document pairs:')
  let pairsExpected = 0
  for (const want of expected.document_pairs) {
    const got = pair(results[want.a], results[want.b])
    out.push(`  ${want.a} / ${want.b}: decoded bytes ${got.decoded_bytes}, document minus URL ${got.document_minus_url}, payTo ${got.pay_to}`)
    if (sameMembers({ a: want.a, b: want.b, ...got }, want)) pairsExpected += 1
    else errors.push(`pair ${want.a} / ${want.b}: computed ${JSON.stringify(got)}`)
  }
  let vectorsOk = 0
  for (const v of vectors) {
    const [comparison, reason] = compare(v.request, v.named)
    if (comparison === v.comparison && reason === v.reason) vectorsOk += 1
    else errors.push(`rule vector ${v.request} | ${v.named}: computed ${comparison}`)
  }
  out.push(`rule vectors: ${vectorsOk}/${vectors.length}`)
  out.push(`expected.json: ${asExpected}/${n} captures and ${pairsExpected}/${expected.document_pairs.length} pairs as expected`)
  if (Object.keys(expected.captures).length !== n) errors.push('expected.json does not list exactly the captures of sample.json')
  console.log([...out, ...errors.map((e) => `✗ ${e}`), errors.length ? 'FAILED' : 'OK'].join('\n'))
  return errors.length ? 1 : 0
}

export { classify, compare, decide, pair }

function run() {
  // A file of the fixture that is missing or is no longer JSON is a failure, not a stack trace.
  try {
    return main()
  } catch (error) {
    console.log(`✗ the fixture could not be read: ${error.name}`)
    console.log('FAILED')
    return 1
  }
}

// Run when called as a script (through a symlinked path too), not when imported.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) process.exitCode = run()
