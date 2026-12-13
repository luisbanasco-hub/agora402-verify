#!/usr/bin/env node
// Ties every capture in this directory to Agora402's sealed probe history, with the repository's own
// verifier (../../agora402-verify.mjs, no dependencies). It checks, for each capture:
//   stored 402 object -> its SHA-256 is named by the history line -> the line is canonical and hashes
//   to its leaf -> RFC 9162 inclusion path reaches the run's Merkle root -> the root is in the run's
//   closing line -> the closing line's hash is stamped in a Bitcoin block.
//   node verify-seal.mjs            uses seal/bitcoin-headers.json (no network)
//   node verify-seal.mjs --network  reads the block header from two public explorers instead
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonical, checkOts, lineHash, rootFromPath, sha256 } from '../../agora402-verify.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const text = (rel) => readFileSync(resolve(here, rel), 'utf8')
const hex = (b) => Buffer.from(b).toString('hex')
const sample = JSON.parse(text('sample.json'))
const proofs = JSON.parse(text('seal/proofs.json'))
const lines = text('seal/lines.jsonl').split('\n').filter(Boolean)
const closingText = text('seal/closing-line.json').replace(/\n$/, '')
const closing = JSON.parse(closingText)
const errors = []
const need = (ok, what) => { if (!ok) errors.push(what) }

need(closing.tipo === 'cierre' && closing.corrida === proofs.run, 'closing line is not the closing of the run')
need(closing.raiz === proofs.merkle_root && closing.mediciones === proofs.tree_size, 'closing line does not carry the Merkle root and its size')
need(canonical(closing) === closingText && lineHash(closingText) === proofs.closing_line_sha256, 'closing line hash')
need(lines.length === proofs.lines.length && lines.length === sample.length, 'one history line and one proof per capture')

sample.forEach((c, i) => {
  const tag = `${c.id} ${c.request_method} ${c.url}`
  const line = lines[i] ?? ''
  const p = proofs.lines[i] ?? {}
  let o = {}
  try { o = JSON.parse(line) } catch { /* reported below */ }
  need(p.id === c.id, `${tag}: proof is for another capture`)
  need(canonical(o) === line, `${tag}: line is not canonical JSON`)
  need(lineHash(line) === p.line_sha256, `${tag}: line hash`)
  need(rootFromPath(p.line_sha256, p.leaf_index, proofs.tree_size, p.audit_path ?? []) === proofs.merkle_root, `${tag}: inclusion path does not reach the root`)
  need(o.tipo === 'medicion' && o.corrida === proofs.run && o.url === c.url && (o.metodo ?? 'GET') === c.request_method && o.codigo_http === 402, `${tag}: line is not this measurement`)
  need(o.crudo_sha256 === c.object_sha256 && o.crudo_tachado === false, `${tag}: the line names another object, or a redacted one`)
  const object = readFileSync(resolve(here, 'objects', `${c.object_sha256}.json`))
  need(hex(sha256(object)) === c.object_sha256, `${tag}: stored object does not hash to its name`)
})

const opts = process.argv.includes('--network') ? {} : { headers: JSON.parse(text('seal/bitcoin-headers.json')) }
const seal = await checkOts(proofs.closing_line_sha256, readFileSync(resolve(here, 'seal', proofs.ots)), opts)
need(seal.status === 'confirmed', `seal: ${seal.status} ${seal.detail}`)

console.log(`${sample.length} captures of run ${proofs.run}: stored object, history line, inclusion in root ${proofs.merkle_root.slice(0, 8)}… (${proofs.tree_size} leaves), closing line ${proofs.closing_line_sha256.slice(0, 8)}…`)
console.log(`seal: ${seal.status} — ${seal.detail}`)
for (const e of errors) console.log(`✗ ${e}`)
console.log(errors.length ? 'NOT VERIFIED' : 'VERIFIED')
process.exitCode = errors.length ? 1 : 0
