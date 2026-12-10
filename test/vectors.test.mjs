// The verification script against real recorded data (vectors/README.md): what verifies must say
// «VERIFIED», and any change to a byte must say «NOT VERIFIED». Node's built-in test runner, no
// dependencies, no network (the Bitcoin header is recorded in vectors/bitcoin-headers.json).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonical, merkleRoot, rootFromPath, urlKey } from '../agora402-verify.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const script = join(here, '..', 'agora402-verify.mjs')
const v = (f) => join(here, '..', 'vectors', f)
const headers = ['--headers', v('bitcoin-headers.json')]
const tmp = mkdtempSync(join(tmpdir(), 'agora402-verify-'))

function run(...args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  const lines = r.stdout.trim().split('\n')
  return { code: r.status, last: lines[lines.length - 1], out: r.stdout }
}

test('a real sealed probe run verifies: chain, canonical JSON, Merkle root, OpenTimestamps up to a Bitcoin block', () => {
  const r = run('run', v('run-0a97b55a.jsonl.gz'), '--ots', v('closing-0a97b55a.ots'), ...headers)
  assert.equal(r.last, 'VERIFIED · verificado', r.out)
  assert.equal(r.code, 0)
  assert.match(r.out, /9632 measurements/)
  assert.match(r.out, /in Bitcoin block 979017/)
})

test('changing one measurement of the run breaks it', () => {
  const lines = gunzipSync(readFileSync(v('run-0a97b55a.jsonl.gz'))).toString('utf8').split('\n')
  lines[41] = lines[41].replace(/"latencia_ms":(\d+)/, (_, n) => `"latencia_ms":${Number(n) + 1}`)
  const f = join(tmp, 'tampered.jsonl.gz')
  writeFileSync(f, gzipSync(lines.join('\n')))
  const r = run('run', f, '--ots', v('closing-0a97b55a.ots'), ...headers)
  assert.equal(r.last, 'NOT VERIFIED · no verificado', r.out)
  assert.equal(r.code, 1)
  assert.match(r.out, /chain broken/)
})

test('a wrong Bitcoin header is caught, and without network the run is incomplete, not verified', () => {
  const h = JSON.parse(readFileSync(v('bitcoin-headers.json'), 'utf8'))
  h['979017'].header = h['979017'].header.replace(/^00/, '01')
  const f = join(tmp, 'headers.json')
  writeFileSync(f, JSON.stringify(h))
  const bad = run('run', v('run-0a97b55a.jsonl.gz'), '--ots', v('closing-0a97b55a.ots'), '--headers', f)
  assert.equal(bad.last, 'NOT VERIFIED · no verificado', bad.out)
  const off = run('run', v('run-0a97b55a.jsonl.gz'), '--ots', v('closing-0a97b55a.ots'), '--offline')
  assert.equal(off.last, 'INCOMPLETE · incompleto', off.out)
  assert.equal(off.code, 2)
})

test('the published measurements of a service reach their closings; a pending seal is reported as such', () => {
  const r = run('measurement', v('probe-history-srv_6wbb6ctjlossmjt6.json'), ...headers)
  assert.equal(r.last, 'INCOMPLETE · incompleto', r.out)
  assert.match(r.out, /0a97b55a\S*: seal confirmed/)
  assert.match(r.out, /d9a8a649\S*: seal pending/)
  const ok = run('measurement', v('probe-history-srv_6wbb6ctjlossmjt6.json'), ...headers, '--allow-pending')
  assert.equal(ok.last, 'VERIFIED · verificado', ok.out)
  const a = JSON.parse(readFileSync(v('probe-history-srv_6wbb6ctjlossmjt6.json'), 'utf8'))
  a.mediciones[0].prueba.camino[0] = a.mediciones[0].prueba.camino[0].replace(/^./, (c) => (c === '0' ? '1' : '0'))
  const f = join(tmp, 'measurement.json')
  writeFileSync(f, JSON.stringify(a))
  assert.equal(run('measurement', f, ...headers, '--allow-pending').last, 'NOT VERIFIED · no verificado')
})

test('the real signed list verifies with the key in did.json, and finds a row by its normalized URL', () => {
  const r = run('list', v('signed-list.json.gz'), '--did', v('did.json'), '--at', '2026-12-06T18:00:00Z', '--url', 'https://humanmirror.fr/api/x402/clean-json/')
  assert.equal(r.last, 'VERIFIED · verificado', r.out)
  assert.match(r.out, /5249 rows/)
  assert.match(r.out, /row for https:\/\/humanmirror\.fr\/api\/x402\/clean-json:/)
  assert.match(r.out, /not anchored in a public log/)
})

test('an expired list, or one with a changed row, does not verify', () => {
  assert.equal(run('list', v('signed-list.json.gz'), '--did', v('did.json'), '--at', '2026-12-08T00:00:00Z').last, 'NOT VERIFIED · no verificado')
  const l = JSON.parse(gunzipSync(readFileSync(v('signed-list.json.gz'))).toString('utf8'))
  l.filas[7].opciones[0].pay_to = '0x0000000000000000000000000000000000000001'
  const f = join(tmp, 'list.json')
  writeFileSync(f, JSON.stringify(l))
  const r = run('list', f, '--did', v('did.json'), '--at', '2026-12-06T18:00:00Z')
  assert.equal(r.last, 'NOT VERIFIED · no verificado')
  assert.match(r.out, /Merkle root of the rows/)
})

test('the constructions, on small inputs anyone can redo by hand', () => {
  assert.equal(canonical({ b: 1, a: [true, null, 'x'] }), '{"a":[true,null,"x"],"b":1}')
  assert.throws(() => canonical({ a: 1.5 }))
  const hs = ['a', 'b', 'c'].map((x) => canonical({ x })).map((l) => Buffer.from(l)).map((b) => require256(b))
  const root = merkleRoot(hs)
  for (let i = 0; i < hs.length; i++) assert.equal(rootFromPath(hs[i], i, 3, pathFor(hs, i)), root)
  assert.equal(urlKey('https://API.Example.com/x//?q=1#f', true), 'https://api.example.com/x?q=1')
  assert.equal(urlKey('https://api.example.com/x/?q=1', false), 'https://api.example.com/x')
  assert.equal(urlKey('http://api.example.com/x', true), null)
})

// Helpers for the small Merkle test: SHA-256 and the RFC 9162 audit path, written independently.
import { createHash } from 'node:crypto'
function require256(b) {
  return createHash('sha256').update(b).digest('hex')
}
function pathFor(hs, i) {
  const H = (...p) => createHash('sha256').update(Buffer.concat(p)).digest()
  const mth = (xs) => (xs.length === 1 ? H(Buffer.from([0]), Buffer.from(xs[0], 'hex')) : (() => { let k = 1; while (k * 2 < xs.length) k *= 2; return H(Buffer.from([1]), mth(xs.slice(0, k)), mth(xs.slice(k))) })())
  const path = (m, xs) => {
    if (xs.length === 1) return []
    let k = 1
    while (k * 2 < xs.length) k *= 2
    return m < k ? [...path(m, xs.slice(0, k)), mth(xs.slice(k))] : [...path(m - k, xs.slice(k)), mth(xs.slice(0, k))]
  }
  return path(i, hs).map((b) => b.toString('hex'))
}

// Since 7 Dec 2026 a probe run also carries catalog lines (`listado`, `alta`, `baja`, with their own
// Merkle root in a `sondeo/v2` closing) and `robots` lines. Built here by hand, with the same
// constructions as above, so anyone can redo it.
test('a run with catalog and robots lines verifies; a closing that leaves a catalog line out does not', async () => {
  const { verifyRun, lineHash, GENESIS } = await import('../agora402-verify.mjs')
  const build = (inRoot, version = 'sondeo/v2', extra = null) => {
    let head = GENESIS
    const lines = []
    const add = (o) => {
      const line = canonical({ ...o, anterior: head })
      lines.push(line)
      head = lineHash(line)
      return head
    }
    const listado = add({ v: 'sondeo/v2', tipo: 'listado', corrida: 'c1', en: '2026-12-07T09:20:00.000Z', altas: 1, bajas: 1, usado: true })
    const alta = add({ v: 'sondeo/v2', tipo: 'alta', listado, endpoint_id: 'e2' })
    const baja = add({ v: 'sondeo/v2', tipo: 'baja', listado, endpoint_id: 'e0' })
    add({ v: 'sondeo/v3', tipo: 'robots', corrida: 'c1', host: 'seller.example', texto_sha256: null })
    if (extra) add(extra)
    const m1 = add({ v: 'sondeo/v3', tipo: 'medicion', corrida: 'c1', endpoint_id: 'e1', estado: 402 })
    const m2 = add({ v: 'sondeo/v3', tipo: 'medicion', corrida: 'c1', endpoint_id: 'e2', estado: 402 })
    const catalog = [listado, alta, baja].slice(0, inRoot)
    const closing = { v: version, tipo: 'cierre', corrida: 'c1', en: '2026-12-07T09:58:00.000Z', mediciones: 2, raiz: merkleRoot([m1, m2]), cierre_anterior: GENESIS }
    add(version === 'sondeo/v2' ? { ...closing, catalogo: catalog.length, raiz_catalogo: merkleRoot(catalog) } : closing)
    return lines
  }
  const good = await verifyRun(build(3), null)
  assert.deepEqual(good.errors, [])
  assert.equal(good.measurements, 2)
  assert.equal(good.catalog, 3)
  assert.equal(good.robots, 1)

  const short = await verifyRun(build(2), null)
  assert.ok(short.errors.some((e) => /says 2 catalog lines and there are 3/.test(e)), short.errors.join('\n'))
  assert.ok(short.errors.some((e) => /catalog Merkle root mismatch/.test(e)), short.errors.join('\n'))

  const old = await verifyRun(build(3, 'sondeo/v1'), null)
  assert.ok(old.errors.some((e) => /leaves 3 catalog lines without a root/.test(e)), old.errors.join('\n'))

  const unknown = await verifyRun(build(3, 'sondeo/v2', { v: 'sondeo/v9', tipo: 'otra' }), null)
  assert.ok(unknown.errors.some((e) => /unknown type otra/.test(e)), unknown.errors.join('\n'))
})
