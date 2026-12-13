// The population-key fixture (fixtures/x402-population-key/README.md): the two checkers must end
// with «OK» and print the same text, the seal must say «VERIFIED», and a changed byte in a stored
// 402 or a changed expectation must say «FAILED». Node's built-in test runner, no dependencies, no
// network (the Bitcoin header is recorded in the fixture). Run: node --test test/population-key.test.mjs
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const here = fileURLToPath(new URL('.', import.meta.url))
const fixture = join(here, '..', 'fixtures', 'x402-population-key')
const python = spawnSync('python3', ['--version'], { encoding: 'utf8' }).status === 0 ? 'python3' : null

function run(cmd, ...args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' })
  const lines = r.stdout.trim().split('\n')
  return { code: r.status, last: lines[lines.length - 1], out: r.stdout }
}
const node = (dir, script, ...args) => run(process.execPath, join(dir, script), ...args)
const py = (dir) => run(python, join(dir, 'check.py'))

// A private copy of the fixture, so that a test can change a byte of it.
function copy() {
  const dir = join(mkdtempSync(join(tmpdir(), 'population-key-')), 'fixture')
  cpSync(fixture, dir, { recursive: true, filter: (src) => !src.includes('__pycache__') })
  return dir
}

test('check.mjs: every pin holds and the sample classifies as expected', () => {
  const r = node(fixture, 'check.mjs')
  assert.equal(r.last, 'OK', r.out)
  assert.equal(r.code, 0)
  assert.match(r.out, /23\/23 lines reach Merkle root 352948a0/)
  assert.match(r.out, /expected\.json: 23\/23 captures and 7\/7 pairs as expected/)
  assert.match(r.out, /rule vectors: 30\/30/)
})

test('check.py prints exactly what check.mjs prints', { skip: python ? false : 'python3 not found' }, () => {
  const p = py(fixture)
  assert.equal(p.last, 'OK', p.out)
  assert.equal(p.code, 0)
  assert.equal(p.out, node(fixture, 'check.mjs').out)
})

test('the seal verifies offline: canonical lines, inclusion paths, closing line, Bitcoin block', () => {
  const r = node(fixture, 'verify-seal.mjs')
  assert.equal(r.last, 'VERIFIED', r.out)
  assert.equal(r.code, 0)
  assert.match(r.out, /block 979917/)
})

test('one changed byte in a stored 402 fails both checkers', () => {
  const dir = copy()
  const name = readdirSync(join(dir, 'objects')).sort()[0]
  const file = join(dir, 'objects', name)
  const bytes = readFileSync(file)
  bytes[bytes.length - 2] ^= 1
  writeFileSync(file, bytes)
  const r = node(dir, 'check.mjs')
  assert.equal(r.last, 'FAILED', r.out)
  assert.notEqual(r.code, 0)
  if (python) {
    const p = py(dir)
    assert.equal(p.last, 'FAILED', p.out)
    assert.notEqual(p.code, 0)
  }
})

test('a changed history line no longer reaches the root', () => {
  const dir = copy()
  const file = join(dir, 'seal', 'lines.jsonl')
  writeFileSync(file, readFileSync(file, 'utf8').replace('"codigo_http":402', '"codigo_http":403'))
  const r = node(dir, 'check.mjs')
  assert.equal(r.last, 'FAILED', r.out)
  assert.notEqual(r.code, 0)
})

test('a changed expectation fails both checkers', () => {
  const dir = copy()
  const file = join(dir, 'expected.json')
  const expected = JSON.parse(readFileSync(file, 'utf8'))
  expected.captures['weather-air'].verdict = 'mismatch'
  writeFileSync(file, JSON.stringify(expected, null, 2) + '\n')
  const r = node(dir, 'check.mjs')
  assert.equal(r.last, 'FAILED', r.out)
  assert.notEqual(r.code, 0)
  if (python) {
    const p = py(dir)
    assert.equal(p.last, 'FAILED', p.out)
    assert.notEqual(p.code, 0)
  }
})
