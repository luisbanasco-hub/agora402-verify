#!/usr/bin/env node
// Runs the x402 measurement-profile reference checker (x402 PR #4563), unmodified, over the records here.
//   node check.mjs <path to specs/extensions/measurement-profile in a clone of the PR>
// It imports the checker's own modules and reads only this directory. No network.
// Exit 0 when every verdict equals expected-output.txt.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const mp = process.argv[2]
if (!mp) { console.error('usage: node check.mjs <path to specs/extensions/measurement-profile>'); process.exit(64) }
const load = (rel) => import(pathToFileURL(resolve(mp, rel)).href)
const { evaluate } = await load('check-fixtures.mjs')
const { verifyHttpRecord } = await load('draft-2/replay.mjs')
const keySet = JSON.parse(readFileSync(resolve(here, 'key-set.json'), 'utf8'))

const lines = []
for (const dir of ['single-get', 'single-post', 'branches']) {
  const read = (name) => readFileSync(resolve(here, dir, name))
  const fixture = JSON.parse(read('record.json'))
  const bytes = Object.fromEntries(['population', 'method', 'observations'].map((n) => [n, read(`${n}.json`)]))
  const reason = evaluate(fixture.pointer, fixture.record, keySet)
  const { summary, ...replay } = verifyHttpRecord(fixture, keySet, bytes)
  lines.push(`${dir}: evaluate() ${reason === null ? 'valid' : 'invalid ' + reason}; verifyHttpRecord() ${JSON.stringify(replay)}; checks ${JSON.stringify(fixture.record.checks.map((c) => [c.id, c.checked, c.failed]))}; terms_source ${fixture.record.definition.terms_source}`)
}
const out = lines.join('\n') + '\n'
process.stdout.write(out)
const same = out === readFileSync(resolve(here, 'expected-output.txt'), 'utf8')
console.log(same ? 'OK: same as expected-output.txt' : 'DIFFERENT from expected-output.txt')
process.exitCode = same ? 0 : 1
