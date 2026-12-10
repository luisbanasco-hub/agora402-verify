# agora402-verify

Check what [Agora402](https://agora402.com) publishes without trusting Agora402.

Agora402 probes every public x402 endpoint four times a day without paying, chains every
measurement by hash, closes each run with a Merkle root, and seals that closing in Bitcoin with
OpenTimestamps. It also publishes a signed list of the measured offers (network, asset, amount,
payTo) so an agent can check a 402 before paying. This repository has what you need to verify all
of that yourself:

| What | Where |
|---|---|
| A dependency-free verification script (Node 20+, built-in modules only) | [`agora402-verify.mjs`](agora402-verify.mjs) — also served at https://agora402.com/agora402-verify.mjs |
| The exact constructions: canonical JSON, hash chain, Merkle tree, probe runs and closings, OpenTimestamps, signed list, published key, URL normalization | [`SPEC.md`](SPEC.md) — the same text as https://agora402.com/verify |
| Real recorded test vectors: one complete sealed probe run confirmed in Bitcoin block 979017, a service's published measurements, a signed list and the key that signed it | [`vectors/`](vectors/) |
| `@agora402/check`: check each x402 402 against the signed list before your agent pays | [`packages/check/`](packages/check/) |
| The source of the other published packages: `@agora402/ai-sdk`, `@agora402/langchain`, `@agora402/agentkit` (npm) and `agora402-check` (Python) | [`packages/`](packages/) — how to use each: https://agora402.com/integrations |
| Runnable agent examples (Vercel AI SDK, LangChain JS and Python, OpenAI Agents SDK JS and Python, Pydantic AI, Coinbase AgentKit, plain Python, MCP): one file each, none pays or holds a key | [`examples/`](examples/) |
| A remote, read-only MCP server for agents, with no key and nothing to install | `https://agora402.com/mcp` — see [Connect the MCP server](#connect-the-mcp-server) |

## Connect the MCP server

Agora402 runs a remote MCP server at `https://agora402.com/mcp`: Streamable HTTP, no API key, no
sign-up, nothing to install or build. Every tool it lists only reads and declares
`readOnlyHint: true`. They search and compare measured x402 services, and `should_i_pay` checks the
URL and the 402 your agent received against what the unpaid probe measured for that endpoint.
Nothing in it pays, signs or touches a wallet.

**Any MCP client.** Add one remote server with this URL and the Streamable HTTP transport. Most
clients take a JSON entry like this one; the name of the transport field and its value vary by
client (`"type": "http"`, `"streamableHttp"`…), so use the one your client documents:

```json
{
  "mcpServers": {
    "agora402": { "type": "http", "url": "https://agora402.com/mcp" }
  }
}
```

**Cline.** In the MCP Servers panel open **Remote Servers**, set **Server Name** to `agora402`,
**Server URL** to `https://agora402.com/mcp`, **Transport Type** to **Streamable HTTP**, and press
**Add Server**. Or, under **Configure** → **Configure MCP Servers**, add this to
`cline_mcp_settings.json`:

```json
{
  "mcpServers": {
    "agora402": {
      "type": "streamableHttp",
      "url": "https://agora402.com/mcp",
      "disabled": false
    }
  }
}
```

Keep `"type": "streamableHttp"`: Cline reads an entry that has a `url` and no `type` as the legacy
SSE transport, which this server does not use.

**Before your agent pays an x402 API**, have it call `should_i_pay` with the URL and the 402 it
received, and not pay when the verdict is `no`. A good first call is `search_services` with
`{"query": "weather", "limit": 5}`.

To see the tools without any client:

```sh
curl -s https://agora402.com/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Verify any claim

```sh
curl -sO https://agora402.com/agora402-verify.mjs

# a whole probe run: every line chained and canonical, the Merkle root, the seal in Bitcoin
node agora402-verify.mjs run vectors/run-0a97b55a.jsonl.gz --ots vectors/closing-0a97b55a.ots

# the published measurements of one service, each up to its sealed closing
curl -s https://agora402.com/v1/sondeo/servicios/srv_6wbb6ctjlossmjt6 > answer.json
node agora402-verify.mjs measurement answer.json

# the signed list against the key in did.json, and the row for one URL
curl -s https://agora402.com/v1/lista-firmada > list.json
curl -s https://agora402.com/.well-known/did.json > did.json
node agora402-verify.mjs list list.json --did did.json --url https://humanmirror.fr/api/x402/clean-json/

# any OpenTimestamps proof of a SHA-256
node agora402-verify.mjs ots <sha256> <file.ots>

# a signed download of «The state of x402» (JSON, CSV or the daily series) against the key in did.json
curl -sO https://agora402.com/state-of-x402-series.csv
curl -sO https://agora402.com/state-of-x402.sig.json
node agora402-verify.mjs download state-of-x402-series.csv --sig state-of-x402.sig.json --did did.json
```

The last line is the verdict: `VERIFIED · verificado` (exit 0), `NOT VERIFIED · no verificado`
with the reasons (exit 1), or `INCOMPLETE · incompleto` (exit 2) when nothing failed but a step
could not be finished — a seal still pending in Bitcoin, or `--offline`. The Bitcoin step reads
block headers from blockstream.info and mempool.space; pass `--headers <file.json>` to use headers
from your own node instead.

What cannot be checked from outside yet is listed in [SPEC.md](SPEC.md#what-you-cannot-check-from-outside-yet).

## Tests

```sh
npm install
npm test
```

Runs the script against the recorded vectors (and against tampered copies, which must fail), then
the tests of `@agora402/check`.

## License

MIT. See [LICENSE](LICENSE). Security reports: [SECURITY.md](SECURITY.md).
