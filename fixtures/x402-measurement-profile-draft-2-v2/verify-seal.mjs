#!/usr/bin/env node
// Ties every capture in this directory to Agora402's sealed probe history, with the repository's own
// verifier (../../agora402-verify.mjs, no dependencies). It checks, for each capture:
//   capture bytes == stored 402 object -> its SHA-256 is named by the history line -> the line is
//   canonical and hashes to its leaf -> RFC 9162 inclusion path reaches the run's Merkle root ->
//   the root is in the run's closing line -> the closing line's hash is stamped in a Bitcoin block.
// Format agora402-sealed-fixture/v2: each row of seal/raw-objects.jsonl is the stored 402 object plus
// `response_headers`, in canonical JSON. Without that member the row is the stored object byte for byte;
// `response_headers` must be exactly the server / via / x-cache / cf-ray headers of the same history line.
//   node verify-seal.mjs            uses seal/bitcoin-headers.json (no network)
//   node verify-seal.mjs --network  reads the block header from two public explorers instead
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonical, checkOts, lineHash, rootFromPath, sha256 } from '../../agora402-verify.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const text = (rel) => readFileSync(resolve(here, rel), 'utf8')
const hex = (b) => Buffer.from(b).toString('hex')
const proofs = JSON.parse(text('seal/proofs.json'))
const lines = text('seal/lines.jsonl').split('\n').filter(Boolean)
const rows = text('seal/raw-objects.jsonl').split('\n').filter(Boolean)
const PUBLIC_HEADERS = ['server', 'via', 'x-cache', 'cf-ray']
const closingText = text('seal/closing-line.json').replace(/\n$/, '')
const closing = JSON.parse(closingText)
const errors = []
const need = (ok, what) => { if (!ok) errors.push(what) }

need(closing.tipo === 'cierre' && closing.corrida === proofs.run, 'closing line is not the closing of the run')
need(closing.raiz === proofs.merkle_root, 'closing line does not carry the Merkle root')
need(lineHash(closingText) === proofs.closing_line_sha256, 'closing line hash')
need(lines.length === proofs.lines.length, 'one history line per proof')
need(proofs.format === 'agora402-sealed-fixture/v2', 'seal/proofs.json is not format agora402-sealed-fixture/v2')
need(rows.length === proofs.lines.filter((p) => p.raw_object_sha256 !== null).length, 'one raw-objects row per capture with a stored object, in order')
let next = 0

const records = {}
for (const dir of new Set(proofs.lines.map((p) => p.record))) {
  records[dir] = { captures: JSON.parse(text(`${dir}/observations.json`)), record: JSON.parse(text(`${dir}/record.json`)).record, latest: '' }
}
proofs.lines.forEach((p, i) => {
  const tag = `${p.record} ${p.request_method} ${p.url}`
  const line = lines[i], o = JSON.parse(line)
  need(canonical(o) === line, `${tag}: line is not canonical JSON`)
  need(lineHash(line) === p.line_sha256, `${tag}: line hash`)
  need(rootFromPath(p.line_sha256, p.leaf_index, proofs.tree_size, p.audit_path) === proofs.merkle_root, `${tag}: inclusion path does not reach the root`)
  need(o.tipo === 'medicion' && o.corrida === proofs.run && o.url === p.url && (o.metodo ?? 'GET') === p.request_method, `${tag}: line is not this measurement`)
  const r = records[p.record], c = r.captures.find((x) => x.url === p.url)
  if (o.en > r.latest) r.latest = o.en
  if (!c) return need(false, `${tag}: no capture`)
  if (c.outcome === 'no_response') need(o.codigo_http === null && c.error === (o.motivo === 'tiempo_agotado' ? 'timeout' : 'connection'), `${tag}: no_response does not match the line`)
  else if (c.outcome === 'unavailable') need((o.intentos ?? 1) > 1, `${tag}: unavailable but the line shows a single attempt`)
  else need(c.status === o.codigo_http, `${tag}: status`)
  if (p.raw_object_sha256 === null) return need(!c.header.observed && !c.body.observed, `${tag}: bytes without a stored object`)
  const row = rows[next++]
  if (row === undefined) return need(false, `${tag}: stored object missing`)
  const { response_headers: headers, ...s } = JSON.parse(row)
  if (headers === null || typeof headers !== 'object' || Array.isArray(headers)) return need(false, `${tag}: raw-objects row has no response_headers object`)
  need(canonical({ ...s, response_headers: headers }) === row, `${tag}: raw-objects row is not canonical JSON`)
  need(hex(sha256(canonical(s))) === p.raw_object_sha256, `${tag}: row without response_headers is not the stored object`)
  need(o.crudo_sha256 === p.raw_object_sha256, `${tag}: the line names another object`)
  const expected = Object.fromEntries(PUBLIC_HEADERS.filter((k) => typeof o.cabeceras?.[k] === 'string').map((k) => [k, o.cabeceras[k]]))
  need(canonical(headers) === canonical(expected), `${tag}: response_headers is not server/via/x-cache/cf-ray of the history line`)
  need((s.payment_required ?? null) === c.header.value && (s.cuerpo ?? null) === c.body.value && s.codigo_http === c.status, `${tag}: capture bytes differ from the stored object`)
})
for (const [dir, r] of Object.entries(records)) need(r.record.definition.as_of === r.latest.replace(/\.\d+Z$/, 'Z'), `${dir}: as_of is not its latest capture time`)

const opts = process.argv.includes('--network') ? {} : { headers: JSON.parse(text('seal/bitcoin-headers.json')) }
const seal = await checkOts(proofs.closing_line_sha256, readFileSync(resolve(here, 'seal', proofs.ots)), opts)
need(seal.status === 'confirmed', `seal: ${seal.status} ${seal.detail}`)

console.log(`${proofs.lines.length} captures of run ${proofs.run}: bytes, history line, inclusion in root ${proofs.merkle_root.slice(0, 8)}… (${proofs.tree_size} leaves), closing line`)
console.log(`seal: ${seal.status} — ${seal.detail}`)
for (const e of errors) console.log(`✗ ${e}`)
console.log(errors.length ? 'NOT VERIFIED' : 'VERIFIED')
process.exitCode = errors.length ? 1 : 0
