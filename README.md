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
