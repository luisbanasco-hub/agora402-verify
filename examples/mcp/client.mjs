// Agora402 from any MCP client: the same calls an agent makes through Agora402's MCP server
// (Streamable HTTP, JSON-RPC 2.0), with no SDK and no dependencies. Node 18+.
//
//   X402_URL=https://<an x402 endpoint> node client.mjs     # should_i_pay: should I pay this 402?
//   QUERY="weather forecast" node client.mjs                 # search_services: search the catalog
//
// AGORA402_URL changes the server (default https://agora402.com; the MCP endpoint is <server>/mcp).
// X402_PAYMENT_REQUIRED passes a 402 you already have; without it, one unpaid GET to X402_URL reads it.
// It never pays, signs or holds a key. Exit code when checking: 0 `yes`, 1 `no`, 2 `review`.
//
// To give the same tools to Claude, Cursor or any MCP host instead, add the server to its config:
//   { "mcpServers": { "agora402": { "type": "http", "url": "https://agora402.com/mcp" } } }
import { pathToFileURL } from 'node:url'

const endpoint = () => `${(process.env.AGORA402_URL ?? 'https://agora402.com').replace(/\/+$/, '')}/mcp`

/** A minimal MCP session over Streamable HTTP: JSON-RPC requests, JSON or SSE answers, session id if the server sets one. */
export function mcpSession(url = endpoint()) {
  let id = 0
  let session = null
  async function send(method, params, notification = false) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notification ? {} : { id: ++id }) }),
      signal: AbortSignal.timeout(10_000),
    })
    session = res.headers.get('mcp-session-id') ?? session
    if (notification) return null
    const text = await res.text()
    // An SSE answer carries the JSON-RPC message in its `data:` lines.
    const json = (res.headers.get('content-type') ?? '').includes('text/event-stream') ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') : text
    const msg = JSON.parse(json)
    if (msg.error) throw new Error(`${method}: ${msg.error.message}`)
    return msg.result
  }
  return {
    initialize: async () => {
      const r = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agora402-examples/mcp', version: '0.1.0' } })
      await send('notifications/initialized', undefined, true)
      return r
    },
    listTools: async () => (await send('tools/list')).tools,
    callTool: async (name, args) => send('tools/call', { name, arguments: args }),
  }
}

/** should_i_pay answers `yes` / `review` / `no` in `verdict`. Anything else, or an error, is `review`: never `yes` without an answer. */
export function decisionOf(result) {
  const a = result?.structuredContent
  if (result?.isError || !a || !Array.isArray(a.reasons)) return 'review'
  if (a.verdict === 'no' || a.reasons.some((m) => m.verdict === 'no')) return 'no'
  return a.verdict === 'yes' && a.reasons.length === 0 ? 'yes' : 'review'
}

/** One unpaid request to read the 402 (x402 servers answer it without charging). Never sends a payment. */
export async function read402(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (res.status !== 402) return null
  return res.headers.get('payment-required') ?? (await res.text())
}

export async function main(env = process.env) {
  const mcp = mcpSession()
  const info = await mcp.initialize()
  const tools = await mcp.listTools()
  console.log(`${info.serverInfo.name}: ${tools.length} tools (${tools.map((t) => t.name).join(', ')})`)
  if (!env.X402_URL) {
    const r = await mcp.callTool('search_services', { query: env.QUERY ?? 'weather forecast', limit: 5 })
    for (const s of r.structuredContent?.results ?? []) console.log(`- ${s.service_id} ${s.name} from $${s.min_price_usd ?? '?'} on ${(s.networks ?? []).join(', ')}`)
    return 0
  }
  const pr = env.X402_PAYMENT_REQUIRED ?? (await read402(env.X402_URL))
  if (pr === null) {
    console.log(`${env.X402_URL} did not answer 402: nothing to pay.`)
    return 0
  }
  // A failed call is `review` (exit 2), never mistaken for `no` or `yes`.
  const r = await mcp.callTool('should_i_pay', { url: env.X402_URL, payment_required: pr }).catch((e) => ({ isError: true, error: String(e.message ?? e) }))
  const decision = decisionOf(r)
  if (r.error) console.error(`Agora402 did not answer: ${r.error}`)
  console.log(JSON.stringify({ decision, reasons: (r.structuredContent?.reasons ?? []).map((m) => ({ code: m.reason, decision: m.verdict, text: m.text })) }, null, 2))
  return { yes: 0, no: 1 }[decision] ?? 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main().catch((e) => {
    console.error(`Agora402 did not answer: ${e.message ?? e}`)
    return process.env.X402_URL ? 2 : 3 // when checking, no answer is `review`
  })
}
