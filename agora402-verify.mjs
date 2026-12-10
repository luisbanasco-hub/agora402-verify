#!/usr/bin/env node
// agora402-verify.mjs — check Agora402's published claims without trusting Agora402.
// No dependencies: Node >= 20 and its built-in modules (crypto, zlib, fs). MIT license.
// Spec of every construction it checks: https://agora402.com/verify
// Source and test vectors: https://github.com/luisbanasco-hub/agora402-verify
//
//   node agora402-verify.mjs run <run.jsonl[.gz]> --ots <closing.ots> [--headers <file.json> | --offline]
//   node agora402-verify.mjs measurement <answer.json> [--headers <file.json> | --offline] [--allow-pending]
//   node agora402-verify.mjs list <signed-list.json[.gz]> --did <did.json> [--at <ISO date>] [--url <url>]
//   node agora402-verify.mjs ots <sha256 hex> <file.ots> [--headers <file.json> | --offline]
//   node agora402-verify.mjs download <file> --sig <state-of-x402.sig.json> --did <did.json> [--path </public/path>]
//   node agora402-verify.mjs url <url>
//
// The last line is the verdict: «VERIFIED · verificado» (exit 0), or «NOT VERIFIED · no verificado»
// with the reasons (exit 1). A step that cannot be completed yet (a seal still pending in Bitcoin, or
// --offline) ends «INCOMPLETE · incompleto» (exit 2): nothing failed, but not everything was checked.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'

// ----------------------------------------------------------------------------------------------
// Constructions (each one is described in the spec, same names)
// ----------------------------------------------------------------------------------------------

export const sha256 = (...parts) => {
  const h = createHash('sha256')
  for (const p of parts) h.update(typeof p === 'string' ? Buffer.from(p, 'utf8') : p)
  return h.digest()
}
const hex = (b) => Buffer.from(b).toString('hex')
const fromHex = (h) => {
  if (typeof h !== 'string' || !/^([0-9a-f]{2})*$/.test(h)) throw new Error(`not lowercase hex: ${String(h).slice(0, 20)}`)
  return Buffer.from(h, 'hex')
}
export const GENESIS = '0'.repeat(64)

/** Canonical JSON: keys sorted by UTF-16 code unit, no whitespace, only strings, safe integers, booleans, null, arrays and objects. */
export function canonical(v) {
  if (v === null) return 'null'
  if (typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v)
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error(`canonical JSON carries integers only, got ${v}`)
    return String(v)
  }
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
  throw new Error(`canonical JSON: unsupported type ${typeof v}`)
}

/** Hash of a line: SHA-256 of its UTF-8 bytes, without the trailing newline. */
export const lineHash = (line) => hex(sha256(line))

/** RFC 9162 leaf and node: leaf = SHA-256(0x00 || 32-byte hash), node = SHA-256(0x01 || left || right). */
const leaf = (h32) => sha256(Buffer.from([0]), h32)
const node = (l, r) => sha256(Buffer.from([1]), l, r)

/** RFC 9162 §2.1.1 Merkle Tree Hash over a list of line hashes (hex). Empty tree: SHA-256 of nothing. */
export function merkleRoot(hashes) {
  if (hashes.length === 0) return hex(sha256(Buffer.alloc(0)))
  const mth = (xs) => {
    if (xs.length === 1) return leaf(xs[0])
    let k = 1
    while (k * 2 < xs.length) k *= 2
    return node(mth(xs.slice(0, k)), mth(xs.slice(k)))
  }
  return hex(mth(hashes.map(fromHex)))
}

/** RFC 9162 §2.1.3.2: the root an inclusion path leads to, or null if the path is malformed. */
export function rootFromPath(hashHex, index, size, path) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return null
  let fn = index
  let sn = size - 1
  let r = leaf(fromHex(hashHex))
  for (const p of path.map(fromHex)) {
    if (sn === 0) return null
    if (fn % 2 === 1 || fn === sn) {
      r = node(p, r)
      while (fn % 2 === 0 && fn !== 0) {
        fn >>= 1
        sn >>= 1
      }
    } else r = node(r, p)
    fn >>= 1
    sn >>= 1
  }
  return sn === 0 ? hex(r) : null
}

/** URL key used by the signed list: https only, no credentials, lowercase host, no fragment, no trailing slashes; with or without the query. */
export function urlKey(u, withQuery) {
  let x
  try {
    x = new URL(u)
  } catch {
    return null
  }
  if (x.protocol !== 'https:' || x.username || x.password) return null
  const path = x.pathname.length > 1 ? x.pathname.replace(/\/+$/, '') : '/'
  return `https://${x.host.toLowerCase()}${path}${withQuery ? x.search : ''}`
}

// ----------------------------------------------------------------------------------------------
// OpenTimestamps (only what a Bitcoin attestation needs)
// ----------------------------------------------------------------------------------------------

const OTS_MAGIC = Buffer.from('004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294', 'hex')
const TAG_BITCOIN = '0588960d73d71901'
const TAG_PENDING = '83dfe30d2ef90c8e'

/** Parses a .ots file and runs its operations: the stamped digest and every attestation with the message it commits to. */
export function readOts(bytes) {
  const b = Buffer.from(bytes)
  if (!b.subarray(0, OTS_MAGIC.length).equals(OTS_MAGIC)) throw new Error('not an OpenTimestamps proof (bad magic)')
  let i = OTS_MAGIC.length
  const version = b[i++]
  if (version !== 1) throw new Error(`unsupported .ots version ${version}`)
  if (b[i++] !== 0x08) throw new Error('only SHA-256 file digests are supported')
  const digest = b.subarray(i, i + 32)
  i += 32
  const need = (n) => {
    if (i + n > b.length) throw new Error('truncated .ots')
  }
  const varuint = () => {
    let v = 0
    let s = 0
    let x
    do {
      need(1)
      x = b[i++]
      v += (x & 0x7f) * 2 ** s
      s += 7
    } while (x & 0x80)
    return v
  }
  const varbytes = () => {
    const n = varuint()
    need(n)
    const r = b.subarray(i, i + n)
    i += n
    return r
  }
  const attestations = []
  const step = (tag, msg) => {
    if (tag === 0x00) {
      need(8)
      const t = hex(b.subarray(i, i + 8))
      i += 8
      const payload = varbytes()
      if (t === TAG_BITCOIN) {
        let j = 0
        let h = 0
        let s = 0
        let x
        do {
          x = payload[j++]
          h += (x & 0x7f) * 2 ** s
          s += 7
        } while (x & 0x80)
        attestations.push({ kind: 'bitcoin', height: h, commitment: hex(msg) })
      } else if (t === TAG_PENDING) attestations.push({ kind: 'pending', calendar: payload.subarray(1).toString('utf8'), commitment: hex(msg) })
      else attestations.push({ kind: 'unknown', tag: t, commitment: hex(msg) })
      return
    }
    let out
    if (tag === 0xf0) out = Buffer.concat([msg, varbytes()])
    else if (tag === 0xf1) out = Buffer.concat([varbytes(), msg])
    else if (tag === 0xf2) out = Buffer.from(msg).reverse()
    else if (tag === 0xf3) out = Buffer.from(hex(msg), 'utf8')
    else if (tag === 0x08) out = sha256(msg)
    else if (tag === 0x02) out = createHash('sha1').update(msg).digest()
    else if (tag === 0x03) out = createHash('ripemd160').update(msg).digest()
    else throw new Error(`unknown .ots operation 0x${tag.toString(16)}`)
    walk(out)
  }
  const walk = (msg) => {
    for (;;) {
      need(1)
      const t = b[i++]
      if (t === 0xff) {
        walk(msg)
        continue
      }
      step(t, msg)
      return
    }
  }
  walk(digest)
  if (i !== b.length) throw new Error('trailing bytes after the .ots timestamp')
  return { digest: hex(digest), attestations }
}

/** Double SHA-256 of an 80-byte header, shown as explorers do (byte-reversed). */
const blockHash = (header) => Buffer.from(sha256(sha256(header))).reverse().toString('hex')

/**
 * The 80-byte header of the block at a height: from --headers ({"<height>": {"hash", "header"}}), or
 * from two public explorers. The merkle root is bytes 36..68 of the header, in internal byte order.
 */
async function headerAt(height, opts) {
  if (opts.headers) {
    const h = opts.headers[String(height)]
    if (!h) return { error: `no header for block ${height} in --headers` }
    const header = fromHex(h.header)
    if (header.length !== 80) return { error: `header of block ${height} is not 80 bytes` }
    if (blockHash(header) !== h.hash) return { error: `header of block ${height} does not hash to ${h.hash}` }
    return { hash: h.hash, header }
  }
  if (opts.offline) return { offline: true }
  const errors = []
  for (const base of ['https://blockstream.info/api', 'https://mempool.space/api']) {
    try {
      const hash = (await (await fetch(`${base}/block-height/${height}`)).text()).trim()
      const header = fromHex((await (await fetch(`${base}/block/${hash}/header`)).text()).trim())
      if (header.length === 80 && blockHash(header) === hash) return { hash, header, source: base }
      errors.push(`${base}: header does not hash to the block hash`)
    } catch (e) {
      errors.push(`${base}: ${e.message}`)
    }
  }
  return { error: `could not read block ${height} (${errors.join('; ')})` }
}

/** Checks that `digestHex` is stamped in Bitcoin by the .ots: confirmed, pending, offline, or an error. */
export async function checkOts(digestHex, otsBytes, opts = {}) {
  let o
  try {
    o = readOts(otsBytes)
  } catch (e) {
    return { status: 'error', detail: e.message }
  }
  if (o.digest !== digestHex) return { status: 'error', detail: `the .ots stamps ${o.digest}, not ${digestHex}` }
  const btc = o.attestations.filter((a) => a.kind === 'bitcoin')
  if (btc.length === 0) return { status: 'pending', detail: `only calendar attestations (${o.attestations.map((a) => a.calendar ?? a.kind).join(', ')}): not in a block yet` }
  const problems = []
  for (const a of btc) {
    const h = await headerAt(a.height, opts)
    if (h.offline) return { status: 'offline', detail: `Bitcoin attestation at block ${a.height} not checked (--offline)` }
    if (h.error) {
      problems.push(h.error)
      continue
    }
    if (hex(h.header.subarray(36, 68)) === a.commitment) {
      return { status: 'confirmed', detail: `in Bitcoin block ${a.height} (${h.hash}), time ${new Date(h.header.readUInt32LE(68) * 1000).toISOString()}` }
    }
    problems.push(`commitment does not match the merkle root of block ${a.height}`)
  }
  return { status: 'error', detail: problems.join('; ') }
}

// ----------------------------------------------------------------------------------------------
// What each command checks
// ----------------------------------------------------------------------------------------------

/** A probe run: every line chained and canonical, the closing covers all measurements with its root, and its hash is sealed. */
export async function verifyRun(lines, otsBytes, opts = {}) {
  const errors = []
  let head = opts.previous ?? null
  let previousClosing = opts.previousClosing ?? null
  const leaves = []
  const catalogLeaves = []
  let robots = 0
  let closing = null
  lines.forEach((line, n) => {
    let o
    try {
      o = JSON.parse(line)
    } catch {
      errors.push(`line ${n + 1}: not JSON`)
      return
    }
    try {
      if (canonical(o) !== line) errors.push(`line ${n + 1}: not canonical JSON`)
    } catch (e) {
      errors.push(`line ${n + 1}: ${e.message}`)
    }
    if (head === null) {
      // The first line of the file: its `anterior` is the hash of the line before it (64 zeros for the very first run).
      head = o.anterior
      if (o.anterior === GENESIS) previousClosing ??= GENESIS
    }
    if (o.anterior !== head) errors.push(`line ${n + 1}: chain broken (anterior ${String(o.anterior).slice(0, 12)}…, expected ${head.slice(0, 12)}…)`)
    const h = lineHash(line)
    head = h
    if (closing) errors.push(`line ${n + 1}: there are lines after the closing`)
    if (o.tipo === 'medicion') leaves.push(h)
    // Catalog lines (what the listing held, added or dropped) have their own Merkle root in the closing.
    else if (o.tipo === 'listado' || o.tipo === 'alta' || o.tipo === 'baja') catalogLeaves.push(h)
    else if (o.tipo === 'cierre') closing = { line, hash: h, o }
    // `robots` (what a host's robots.txt said) and `nota` are covered by the chain, not by a root.
    else if (o.tipo === 'robots') robots++
    else if (o.tipo !== 'nota') errors.push(`line ${n + 1}: unknown type ${o.tipo}`)
  })
  if (!closing) errors.push('the file has no closing line (tipo "cierre")')
  else {
    if (closing.o.mediciones !== leaves.length) errors.push(`the closing says ${closing.o.mediciones} measurements and there are ${leaves.length}`)
    const root = merkleRoot(leaves)
    if (closing.o.raiz !== root) errors.push(`Merkle root mismatch: closing says ${closing.o.raiz}, recomputed ${root}`)
    if (previousClosing !== null && closing.o.cierre_anterior !== previousClosing) errors.push('the closing does not point to the previous closing')
    // A `sondeo/v2` closing also commits to the catalog lines of the run: how many, and their Merkle root.
    if (closing.o.v === 'sondeo/v2') {
      if (closing.o.catalogo !== catalogLeaves.length) errors.push(`the closing says ${closing.o.catalogo} catalog lines and there are ${catalogLeaves.length}`)
      const catalogRoot = merkleRoot(catalogLeaves)
      if (closing.o.raiz_catalogo !== catalogRoot) errors.push(`catalog Merkle root mismatch: closing says ${closing.o.raiz_catalogo}, recomputed ${catalogRoot}`)
    } else if (catalogLeaves.length > 0) errors.push(`a ${closing.o.v} closing leaves ${catalogLeaves.length} catalog lines without a root`)
  }
  const seal = closing && otsBytes ? await checkOts(closing.hash, otsBytes, opts) : { status: 'error', detail: 'no .ots given (--ots)' }
  return {
    lines: lines.length,
    measurements: leaves.length,
    catalog: catalogLeaves.length,
    robots,
    closing: closing ? { hash: closing.hash, root: closing.o.raiz, at: closing.o.en, previous: closing.o.cierre_anterior } : null,
    seal,
    errors,
  }
}

/** An answer of GET /v1/sondeo/servicios/{id}: each measurement up to its closing, and each closing's seal. */
export async function verifyMeasurements(answer, opts = {}) {
  const errors = []
  const seals = []
  const closings = answer.cierres ?? {}
  const checked = new Map()
  for (const m of answer.mediciones ?? []) {
    const tag = `measurement ${String(m.hash).slice(0, 12)}…`
    if (lineHash(m.linea) !== m.hash) errors.push(`${tag}: SHA-256 of the line is not its hash`)
    try {
      if (canonical(JSON.parse(m.linea)) !== m.linea) errors.push(`${tag}: line is not canonical JSON`)
    } catch (e) {
      errors.push(`${tag}: ${e.message}`)
    }
    const c = closings[m.cierre]
    if (!c) {
      errors.push(`${tag}: its closing ${m.cierre} is not in the answer`)
      continue
    }
    if (lineHash(c.linea) !== c.hash) errors.push(`closing ${c.hash.slice(0, 12)}…: SHA-256 of the line is not its hash`)
    const co = JSON.parse(c.linea)
    if (co.raiz !== c.raiz || co.mediciones !== c.mediciones) errors.push(`closing ${c.hash.slice(0, 12)}…: root or size differ from its line`)
    if (!m.prueba || m.prueba.tamano !== co.mediciones) errors.push(`${tag}: proof size is not the closing's measurement count`)
    else if (rootFromPath(m.hash, m.prueba.indice, m.prueba.tamano, m.prueba.camino) !== co.raiz) errors.push(`${tag}: inclusion path does not reach the closing root`)
    if (!checked.has(c.hash)) {
      const s = c.sello?.ots_base64 ? await checkOts(c.hash, Buffer.from(c.sello.ots_base64, 'base64'), opts) : { status: 'error', detail: 'closing without .ots' }
      checked.set(c.hash, s)
      seals.push({ closing: c.hash, ...s })
    }
  }
  if ((answer.mediciones ?? []).length === 0) errors.push('the answer has no measurements')
  return { measurements: (answer.mediciones ?? []).length, seals, errors }
}

/** The signed list: Ed25519 over the canonical content with the key in did.json, validity, rows and Merkle root. */
export function verifyList(answer, did, opts = {}) {
  const errors = []
  const notes = []
  const jws = answer.lista?.signature
  if (!jws) return { errors: ['the list is not signed (lista: null)'], notes }
  const [h, p, s] = jws.split('.')
  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'))
  if (header.alg !== 'EdDSA') errors.push(`JWS alg is ${header.alg}, expected EdDSA`)
  const method = (did.verificationMethod ?? []).find((v) => v.id === header.kid)
  if (!method) errors.push(`kid ${header.kid} is not in did.json`)
  else {
    const key = createPublicKey({ key: method.publicKeyJwk, format: 'jwk' })
    if (!verifySignature(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s, 'base64url'))) errors.push('Ed25519 signature does not verify with the key in did.json')
  }
  const content = answer.contenido
  if (Buffer.from(p, 'base64url').toString('utf8') !== canonical(content)) errors.push('the signed payload is not the canonical JSON of `contenido`')
  const now = Math.floor((opts.at ? new Date(opts.at).getTime() : Date.now()) / 1000)
  if (now > content.validUntil) errors.push(`expired at ${new Date(content.validUntil * 1000).toISOString()}: download the current one`)
  if (now < content.issuedAt) errors.push('issuedAt is in the future')
  const rows = answer.filas ?? []
  if (rows.length !== content.filas) errors.push(`content says ${content.filas} rows, the answer has ${rows.length}`)
  const root = merkleRoot(rows.map((r) => lineHash(canonical(r))))
  if (root !== content.raiz) errors.push(`Merkle root of the rows is ${root}, the signed content says ${content.raiz}`)
  if (content.registro === null || answer.prueba === null) notes.push('not anchored in a public log (registro: null): the signature proves Agora402 issued this list, not that every client got the same one')
  let match = null
  if (opts.url) {
    for (const q of [true, false]) {
      const k = urlKey(opts.url, q)
      const found = k && rows.filter((r) => urlKey(r.url, q) === k)
      if (found && found.length > 0) {
        match = { key: k, rows: found }
        break
      }
    }
    if (!match) errors.push(`no row for ${opts.url} (key ${urlKey(opts.url, true)})`)
  }
  return { rows: rows.length, root, kid: header.kid, validUntil: new Date(content.validUntil * 1000).toISOString(), match, errors, notes }
}

/**
 * A signed download (the «state of x402» files): SHA-256 of the file's exact bytes == `carga.archivos[path]`,
 * and the detached JWS — base64url(canonical({alg, kid})) + "." + base64url(canonical(carga)) + "." + firma —
 * verifies with the key of `kid` in did.json.
 */
export function verifyDownload(bytes, sig, did, path) {
  const errors = []
  const hashes = sig?.carga?.archivos ?? {}
  const digest = hex(sha256(bytes))
  if (!(path in hashes)) errors.push(`the signature does not cover ${path} (it covers ${Object.keys(hashes).join(', ') || 'nothing'})`)
  else if (hashes[path] !== digest) errors.push(`SHA-256 of the file is ${digest}, the signature says ${hashes[path]} for ${path}`)
  const f = sig?.firma
  if (!f) {
    errors.push(`not signed (firmada: ${sig?.firmada ?? 'missing'})`)
    return { path, digest, kid: null, errors }
  }
  if (f.alg !== 'EdDSA') errors.push(`JWS alg is ${f.alg}, expected EdDSA`)
  const method = (did.verificationMethod ?? []).find((v) => v.id === f.kid)
  if (!method) errors.push(`kid ${f.kid} is not in did.json`)
  else {
    const h = Buffer.from(canonical({ alg: f.alg, kid: f.kid })).toString('base64url')
    const p = Buffer.from(canonical(sig.carga)).toString('base64url')
    const key = createPublicKey({ key: method.publicKeyJwk, format: 'jwk' })
    if (!verifySignature(null, Buffer.from(`${h}.${p}`), key, Buffer.from(f.firma, 'base64url'))) errors.push('Ed25519 signature does not verify with the key in did.json')
  }
  return { path, digest, kid: f.kid, errors }
}

// ----------------------------------------------------------------------------------------------
// Command line
// ----------------------------------------------------------------------------------------------

const readMaybeGz = (f) => {
  const b = readFileSync(f)
  return b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b
}
const readJson = (f) => JSON.parse(readMaybeGz(f).toString('utf8'))

function verdict(errors, incomplete) {
  if (errors.length > 0) {
    for (const e of errors) console.log(`  ✗ ${e}`)
    console.log('NOT VERIFIED · no verificado')
    return 1
  }
  if (incomplete.length > 0) {
    for (const e of incomplete) console.log(`  … ${e}`)
    console.log('INCOMPLETE · incompleto')
    return 2
  }
  console.log('VERIFIED · verificado')
  return 0
}

function sealOutcome(s, errors, incomplete, allowPending) {
  if (s.status === 'error') errors.push(`seal: ${s.detail}`)
  else if (s.status === 'offline' || (s.status === 'pending' && !allowPending)) incomplete.push(`seal ${s.status}: ${s.detail}`)
}

export async function main(argv) {
  const [cmd, ...rest] = argv
  const flags = {}
  const pos = []
  for (let k = 0; k < rest.length; k++) {
    if (rest[k].startsWith('--')) {
      const name = rest[k].slice(2)
      if (['offline', 'allow-pending'].includes(name)) flags[name] = true
      else flags[name] = rest[++k]
    } else pos.push(rest[k])
  }
  const opts = { offline: !!flags.offline, headers: flags.headers ? readJson(flags.headers) : null }
  const errors = []
  const incomplete = []
  if (cmd === 'run' && pos[0]) {
    const lines = readMaybeGz(pos[0]).toString('utf8').split('\n').filter((l) => l.length > 0)
    const r = await verifyRun(lines, flags.ots ? readFileSync(flags.ots) : null, { ...opts, previous: flags.previous ?? null, previousClosing: flags['previous-closing'] ?? null })
    console.log(`run: ${r.lines} lines, ${r.measurements} measurements${r.catalog ? `, ${r.catalog} catalog lines` : ''}, chain and canonical JSON checked`)
    if (r.closing) console.log(`closing ${r.closing.hash} at ${r.closing.at}, Merkle root ${r.closing.root}`)
    console.log(`seal: ${r.seal.status} — ${r.seal.detail}`)
    errors.push(...r.errors)
    sealOutcome(r.seal, errors, incomplete, !!flags['allow-pending'])
  } else if (cmd === 'measurement' && pos[0]) {
    const r = await verifyMeasurements(readJson(pos[0]), opts)
    console.log(`${r.measurements} measurements: line hash, canonical JSON and inclusion up to the closing checked`)
    for (const s of r.seals) {
      console.log(`closing ${s.closing}: seal ${s.status} — ${s.detail}`)
      sealOutcome(s, errors, incomplete, !!flags['allow-pending'])
    }
    errors.push(...r.errors)
  } else if (cmd === 'list' && pos[0] && flags.did) {
    const r = verifyList(readJson(pos[0]), readJson(flags.did), { at: flags.at, url: flags.url })
    if (r.rows !== undefined) console.log(`signed list: ${r.rows} rows, root ${r.root}, key ${r.kid}, valid until ${r.validUntil}`)
    if (r.match) for (const row of r.match.rows) console.log(`row for ${r.match.key}: ${canonical(row)}`)
    for (const n of r.notes) console.log(`  note: ${n}`)
    errors.push(...r.errors)
  } else if (cmd === 'ots' && pos[0] && pos[1]) {
    const s = await checkOts(pos[0], readFileSync(pos[1]), opts)
    console.log(`seal: ${s.status} — ${s.detail}`)
    sealOutcome(s, errors, incomplete, !!flags['allow-pending'])
  } else if (cmd === 'download' && pos[0] && flags.sig && flags.did) {
    const path = flags.path ?? `/${pos[0].split(/[\\/]/).pop()}`
    const r = verifyDownload(readFileSync(pos[0]), readJson(flags.sig), readJson(flags.did), path)
    console.log(`download ${r.path}: SHA-256 ${r.digest}${r.kid ? `, signed by ${r.kid}` : ''}`)
    errors.push(...r.errors)
  } else if (cmd === 'url' && pos[0]) {
    console.log(`with query:    ${urlKey(pos[0], true)}`)
    console.log(`without query: ${urlKey(pos[0], false)}`)
    return urlKey(pos[0], true) ? 0 : 1
  } else {
    console.log('usage: see the header of this file, or https://agora402.com/verify')
    return 1
  }
  return verdict(errors, incomplete)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.log(`  ✗ ${e.message}`)
      console.log('NOT VERIFIED · no verificado')
      process.exit(1)
    },
  )
}
