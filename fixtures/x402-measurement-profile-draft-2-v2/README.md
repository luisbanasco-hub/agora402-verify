# Agora402 records for `x402-measurement-profile/draft-2`, fixture format v2

Real unpaid-probe captures from one sealed Agora402 run, written as draft-2 measurement records
([x402-foundation/x402 PR #4563](https://github.com/x402-foundation/x402/pull/4563)), signed with
Agora402's published key, with every piece of evidence pinned. They were made as the outside fixture
asked for in [#4127](https://github.com/x402-foundation/x402/issues/4127).

Draft-2 is a proposal under review, not an adopted x402 standard. These files follow the PR at commit
`1ccf03d25784d16736bd1da6ad25fba79c3ed14d` and may not match a later draft.

Nothing here was made up for the purpose: every capture is a line of the sealed probe run named in
`seal/proofs.json` (`run`), whose closing line is stamped in Bitcoin.

This is format `agora402-sealed-fixture/v2` (`format` in `seal/proofs.json`, `fixture` in
`run-summary.json`). The records are the same draft-2 records as in
[`../x402-measurement-profile-draft-2/`](../x402-measurement-profile-draft-2/), which is unchanged; v2 adds
`response_headers` to `seal/raw-objects.jsonl` and `terms_present` to `run-summary.json` (see the seal, below).

## What is here

| Path | What |
|---|---|
| `single-get/` | One resource, one unpaid GET, under the pinned method `x402-http-envelope/draft-2`. Expected: `valid`, `reproduced`. |
| `single-post/` | The same resource probed by POST, the verb its own 402 declares. Draft-2 defines no POST method, so the record names its own (`agora402-sondeo/v3#post-declared`). Expected: `valid`, then `not_evaluated / definition_missing` from the reducer. |
| `branches/` | One real capture for each reducer outcome seen in the run. `cases.json` names the outcome of each and how many captures of the run share it. Expected: `valid`, `reproduced`. |
| `run-summary.json` | The whole run (every resource listed as GET) through `summarizeHttp()`, and `terms_present` over every 402 of the run: counts only. |
| `key-set.json` | The key the records name, `did:web:agora402.com#llave-1`, as published at https://agora402.com/.well-known/did.json (a recorded copy is in [`../../vectors/did.json`](../../vectors/did.json)). |
| `seal/` | What ties each capture to the sealed history: the history lines, the stored 402 objects, inclusion proofs, the run's closing line, its OpenTimestamps proof and the Bitcoin block header. |
| `check.mjs`, `check.py` | Run the PR's two reference implementations, unmodified, over the three records. |
| `verify-seal.mjs` | Checks `seal/` with this repository's verifier. |
| `expected-output.txt` | What `check.mjs` prints. |

Each record directory has the same four files as the PR's own fixtures: `record.json` (`pointer`,
`record`, `expect`), `population.json`, `method.json` and `observations.json`. The record pins the
exact bytes of the last three.

## Check it yourself

```sh
git clone https://github.com/luisbanasco-hub/agora402-verify
git clone --branch measurement-profile-draft https://github.com/CSOAI-ORG/x402
git -C x402 checkout 1ccf03d25784d16736bd1da6ad25fba79c3ed14d

cd agora402-verify/fixtures/x402-measurement-profile-draft-2-v2
node check.mjs ../../../x402/specs/extensions/measurement-profile     # JavaScript reference checker
python3 check.py ../../../x402/specs/extensions/measurement-profile   # Python one; needs `cryptography`
node verify-seal.mjs                                                  # the seal, offline
```

`check.mjs` and `check.py` import the PR's modules and add no rule of their own. None of the three
commands uses the network; `node verify-seal.mjs --network` reads the Bitcoin header from two public
explorers instead of `seal/bitcoin-headers.json`.

## How a probe line becomes a draft-2 capture

The probe was not built for draft-2, so some things had to be mapped. Each choice is stated here so
you can disagree with it.

| In the probe | In the capture | Why |
|---|---|---|
| A 402 | `outcome: response`, `status: 402`, the `PAYMENT-REQUIRED` value and the body as stored | The header value is what `fetch` returned from `headers.get()`, not the bytes on the wire. |
| A 402 whose stored object was redacted (the probe strips anything that looks like a credential before storing) | `status: 402`, header and body unobserved | The stored bytes are no longer the captured bytes, so they are not offered as evidence. |
| Any other status | The status, header and body unobserved | The probe keeps the full response only for a 402. |
| No response, timeout | `no_response`, `error: timeout` | |
| No response, any other network error | `no_response`, `error: connection` | The probe does not record whether it was DNS, TLS or the connection. `connection` overstates that class. |
| A response that only arrived on the retry | `unavailable` | The probe retries once after a failed attempt; the pinned method has `retries: 0`. A resource that failed both attempts also failed the first, so it stays `no_response`. |

Other choices:

- `payment_expected: true`: every resource comes from an x402 listing that Agora402's catalog indexes.
- `timeout_ms: 8000` is the probe's timeout. Redirects are not followed.
- `as_of` is the time of the latest capture in the record, cut to seconds.
- `x402.payto-nonzero` is under `not_measured`: the probe reads `payTo`, but these records do not report it as a check.
- In `single-post/`, the two counts apply draft-2's definitions to a capture taken with a method draft-2 does not define. That is what the record is there to show; the reducer declines to evaluate it.

## How the captures in `branches/` were chosen

Every GET capture of the run went through the reducer and was put in a class by its outcome:
availability, challenge correctness, the status when it was not 402, the state of the header and of
the body, the term source, agreement between header and body, whether the body is byte-identical to
the decoded header, and whether `resource.url` equals the requested URL. From each class, the capture
whose URL has the lowest SHA-256 was taken. Nothing was picked by hand.

The counts in `branches/record.json` describe these resources and nothing else. They are not
rates. A resource listed in a failing class answered one unpaid request that way at one moment from
one vantage point.

## The seal

Agora402 chains every probe line by hash, closes each run with an RFC 9162 Merkle root over its
measurement lines, and timestamps the closing line with OpenTimestamps
([SPEC.md](../../SPEC.md)). Draft-2 has no member for this, so it travels next to the records:

- `seal/lines.jsonl`: the history line of each capture, byte for byte.
- `seal/raw-objects.jsonl`: one row per capture that has a stored 402 object, in the order of `seal/proofs.json`: the
  stored object plus `response_headers`, in canonical JSON. Removing `response_headers` gives the stored object byte for
  byte, which the line names by SHA-256.
- `seal/proofs.json`: for each line, its leaf index and audit path; the tree size, the root and the hash of the closing line.
- `seal/closing-line.json`, `seal/closing-<hash>.ots`, `seal/bitcoin-headers.json`: the closing line, its timestamp proof and the header of the Bitcoin block.

`response_headers` holds only `server`, `via`, `x-cache` and `cf-ray`, each only if that response's history line recorded
it (`cabeceras`); `verify-seal.mjs` checks them against that line. In `run-summary.json`, `terms_present.body_only` is
split into `body_only_declared_hop` (the line has `via` or `x-cache`) and `body_only_no_declared_evidence` (neither); a
declared hop on the path does not show that it removed the `PAYMENT-REQUIRED` header.

The lines use the probe's Spanish field names. The ones `verify-seal.mjs` reads: `tipo` (kind:
`medicion`, a measurement, or `cierre`, a closing), `corrida` (run), `en` (time), `url`, `metodo`
(request method, GET when absent), `codigo_http` (status), `crudo_sha256` (SHA-256 of the stored 402
object), `cabeceras` (response headers), `intentos` (attempts), `motivo` (reason of a failure) and `raiz` (Merkle root).

`run-summary.json` is the exception: its observations are not published here. Each one is a
line of the same sealed run, so they can be published later and checked against the same root.
