// Re-derives the echoed-spelling claim live, instead of matching a frozen digest.
// node reproduce.mjs   (Node 18+, no dependencies; GET only, no payment)
import { readFileSync } from 'node:fs'
const w = JSON.parse(readFileSync(new URL('./witness.json', import.meta.url)))
const flat = (o, p = '', out = {}) => {
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) flat(v, `${p}/${k}`, out)
  else out[p] = o
  return out
}
const docs = []
for (const c of w.captures) {
  const r = await fetch(c.url, { redirect: 'manual' })
  const pr = r.headers.get('payment-required')
  console.log(`${c.request_path}: HTTP ${r.status}${pr ? '' : ' (no PAYMENT-REQUIRED header)'}`)
  if (r.status !== 402 || !pr) { console.log('STALE: the gate no longer answers as captured'); process.exit(2) }
  docs.push(flat(JSON.parse(Buffer.from(pr, 'base64').toString('utf8'))))
}
const keys = new Set([...Object.keys(docs[0]), ...Object.keys(docs[1])])
const diff = [...keys].filter(k => JSON.stringify(docs[0][k]) !== JSON.stringify(docs[1][k])).sort()
console.log(`leaves: ${keys.size}, differing: ${diff.join(', ') || 'none'}`)
const ok = diff.length === 1 && diff[0] === '/resource/url'
console.log(ok ? 'HOLDS: same offer, only resource.url differs (alias)' : 'DOES NOT HOLD today: see the differing leaves')
process.exit(ok ? 0 : 1)
