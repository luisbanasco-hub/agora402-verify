# Agora402 captures for the x402 population key

Twenty-three real 402 responses from one sealed Agora402 probe run, each pinned by SHA-256 and tied to
the run's Merkle root, classified under the population-key rules discussed in
[x402-foundation/x402 PR #4563](https://github.com/x402-foundation/x402/pull/4563): is the URL a 402
names (`resource.url`) the URL that was requested, another spelling of it, or something else.

Those rules are a proposal under discussion in that thread, not an adopted x402 standard and not yet
part of a draft. This directory follows the thread as it stood on 13 December 2026 and states every
place where the thread left a choice open.

Nothing here was made up for the purpose: every capture is a line of probe run `c-20261213T032008Z`
(13 December 2026, 03:20 UTC, 14,372 unpaid requests, 8,390 answered 402), whose closing line is
stamped in Bitcoin block 979917. No request was made to build this sample.

It is a sample because the full measurement history is not published here; these are the captures
needed to exercise each rule.

## What is here

| Path | What |
|---|---|
| `sample.json` | The 23 captures: an id, the request method, the requested URL, the SHA-256 of the stored 402 and the rule it exercises. |
| `objects/<sha256>.json` | The stored 402 of each capture, byte for byte, named by its SHA-256. 22 files: two captures of one gate stored the same bytes. |
| `expected.json` | The expected classification, written by hand before the checkers existed (it is in an earlier commit than they are). |
| `check.mjs`, `check.py` | The same program twice. Each checks the pins, reclassifies the sample and compares with `expected.json`. No dependencies, no network. |
| `rule-vectors.json` | Thirty synthetic URL pairs (`.example` hosts, not captures) for the comparison rules that no capture of the run exercises. |
| `seal/` | The history line of each capture, its inclusion path, the run's closing line, its OpenTimestamps proof and the Bitcoin block header. |
| `verify-seal.mjs` | Checks `seal/` with this repository's verifier, up to the Bitcoin block. |
| `run-aggregates.json` | Counts over the whole run: under these rules, and as posted in the thread. Aggregates only. |

## Check it yourself

```sh
git clone https://github.com/luisbanasco-hub/agora402-verify
cd agora402-verify/fixtures/x402-population-key
node check.mjs          # Node 20 or newer
python3 check.py        # Python 3.9 or newer, standard library only
node verify-seal.mjs    # the seal, offline
shasum -a 256 objects/* # each file is named by its own hash
```

`check.mjs` and `check.py` print the same text and end with `OK`. `node verify-seal.mjs --network`
reads the Bitcoin header from two public explorers instead of `seal/bitcoin-headers.json`.

## The rules the checkers apply

**1. Read the document.** From `PAYMENT-REQUIRED` when the response has it and it is base64 of a UTF-8
JSON object; from the body only otherwise. x402 v2 puts the challenge in that header and leaves the
body to the server, and the thread's document witness compares `PAYMENT-REQUIRED`. Neither readable:
`not_measured / no_document`.

**2. Find the URL it names.** `x402Version` 2: `resource.url`. `x402Version` 1: the first
`accepts[].resource`. No declared version, or the member is missing: `not_measured`, with the reason
(`no_version`, `v2_no_resource_url`, `v1_no_accepts_resource`). A missing field is not a different
resource.

**3. Compare it with the requested URL**, which is the endpoint the listing published.

- Scheme and host are compared in lower case, a default port is dropped, one trailing slash of the
  path is dropped. Nothing else is normalized: not percent-encoding, not letter case in the path, not
  an internationalized host name.
- The query is compared only when the listed endpoint declares one. A fragment is ignored.
- A value that starts with one `/` is resolved against the origin that answered. The probe does not
  follow redirects, so that is the origin it requested. Any other value that is not an `http` or
  `https` URL: `not_measured / named_url_unreadable`.
- The result is the first that applies: `other_host`, `other_path`, `other_scheme`, `other_query`,
  `identical`.

**4. Decide.**

| Comparison | Verdict |
|---|---|
| `identical` | `identical` |
| `other_scheme`, `other_query` | `alias`, by the id witness: host and path agree, so it is a second spelling of the same id |
| `other_path`, and the URL it names was also requested in the sample | the document witness against that call: `alias` if it passes, `mismatch` if it fails |
| `other_path`, and it was not | `not_decided / canonical_call_not_in_sample`. It takes one more unpaid request to decide |
| `other_host` | `not_decided / forwarded_or_mismatch_needs_listing` |

*Id witness.* The thread says to normalize the id `resource.url` names and compare it with the id the
listing published, without saying how an id is normalized. Here the id is the host and path after
rule 3, so the witness passes exactly when host and path agree and never for another path.

*Document witness.* The document of the request and the document of the call to the URL it names,
read from the same place, are equal once the member that names the URL is left out (`resource.url`;
in v1, `accepts[].resource`): same members in the same order with the same values. The checkers
compare parsed JSON, so white space and the spelling of a number are not compared; `decoded bytes`
in their output says separately whether the two documents are the same bytes with nothing left out.

*payTo.* The thread compares the challenge's `payTo` with the listing's. The listing is not part of
the sealed run, so the checkers compare `accepts[].payTo` between the two calls, and leave
`forwarded` against `mismatch` undecided.

## The captures

| Id | Requested → named | Result | What it exercises |
|---|---|---|---|
| `minia2a-doubled-prefix` | `minia2a.uk/x402/x402-uuid` → the same | `identical` | The doubled spelling `/x402/x402-<id>` the thread names. See below. |
| `header-only-empty-body` | `mungi.qd.je/v1/x402-audit` → the same | `identical` | The body is `{}`; the whole challenge is in the header. |
| `query-not-declared` | `horizonpulse.dev/api/funding-report` → `…?id=2026-10-26-…` | `identical` | A query the listed endpoint does not declare is not compared. |
| `v1-accepts-resource` | `mugenradio.com/api/x402/wav/dusk-rain` → the same | `identical` | v1, body only, read from `accepts[].resource`. |
| `header-absolute-body-relative` | `api.maxwellinternational.ai/v1/direct/professional-services/profile` → the same | `identical` | The header names an absolute URL; the body of the same response carries `resource` as a bare relative string. |
| `template-in-challenge` | `api.freestylevault.com/v1/quarters/2026-Q2/changes` → `…/[quarter]/changes` | `other_path`, `not_decided` | The challenge names the route template of the listed path. |
| `template-in-listing` | `x402-factory.com/v1/aviation/delay-risk/:iata` → `…/BNA` | `other_path`, `not_decided` | The reverse: the listing publishes the template. |
| `weather-air` | `weather.cyberwarex.com/air` → `/current` | `other_path`, `alias` (document witness) | The named path is in the run, so the witness can be evaluated. |
| `weather-current` | `weather.cyberwarex.com/current` → the same | `identical` | The canonical call for `weather-air`. |
| `weather-weather` | `weather.cyberwarex.com/weather` → `/forecast` | `other_path`, `alias` (document witness) | Same pattern, second pair. |
| `weather-forecast` | `weather.cyberwarex.com/forecast` → the same | `identical` | The canonical call for `weather-weather`. |
| `screen-mcp` | `x402.rendraputra.dev/mcp` → `/screen` | `other_path`, `alias` (document witness) | The two stored 402 objects are the same bytes. |
| `screen-screen` | `x402.rendraputra.dev/screen` → the same | `identical` | The canonical call for `screen-mcp`. |
| `v1-other-path` | `x402.holoworld.com/api/mint` → `/api/buy-nft` | `other_path`, `not_decided` | v1 naming a path the run does not request. |
| `other-host-idn` | `fragrance.xn--soora-pta.com/…` → `fragrance.soñora.com/…` | `other_host`, `not_decided` | The same name in punycode and in Unicode; hosts are compared as written. |
| `other-host-deploy` | `kestrova.dev/honeypot-check` → `kestrova-api.onrender.com/…` | `other_host`, `not_decided` | The challenge names the deployment host behind the listed domain. |
| `other-scheme` | `https://businessdayapi.com/v1/check` → `http://…` | `other_scheme`, `alias` (id witness) | Same host and path, `http` named for an `https` request. |
| `no-version` | `indo-news-api.vercel.app/briefing` | `not_measured / no_version` | A 402 with a JSON body, no version and no header. |
| `v2-no-resource-url` | `netintel.dev/domain/vet` | `not_measured / v2_no_resource_url` | v2 with `accepts[]` and `payTo` and no `resource`. |
| `named-url-unreadable` | `agents.digital-energy.io/v1/rpc` (POST) → `digital-energy-rpc` | `not_measured / named_url_unreadable` | `resource.url` is a bare name. |
| `uniform-signals`, `uniform-wallets`, `uniform-tokens-stats` | `api.cabalspy.xyz/v1/signals`, `/v1/wallets`, `/v1/tokens/stats` → each the same | `identical` | A gate that answers every endpoint with one document. See below. |

## The two gates the thread asked for

**A uniform-challenge gate: there is one.** `api.cabalspy.xyz` answered its 12 listed endpoints with the
same document; three are here. The decoded `PAYMENT-REQUIRED` documents differ in exactly one string,
the URL. Each capture is `identical` on its own, and `document pairs` in the checker output shows what
the document witness would say about any two of them: the same unit. They are three different
endpoints of the listing.

**An echoed-spelling gate: no clean example.** `minia2a-doubled-prefix` is a request for
`/x402/x402-uuid` on the gate whose operator describes it, in the thread, as echoing the requested
spelling into `resource.url`. One capture cannot show an echo. It shows a request answered with its
own URL, which is `identical`. The call the thread compares it with, `/x402/<id>`, is not in the
run, and nowhere in the run were two spellings of one resource both requested. The capture is here so
that the spelling is on the table, not as evidence of the echo.

**The same-host, other-path pair of the thread.** `/air` and `/current` on `weather.cyberwarex.com`
answered with `PAYMENT-REQUIRED` documents that are the same bytes, `resource.url` included: both name
`/current`. `/weather` and `/forecast` likewise both name `/forecast`. The bodies of the same responses
do differ, because the body names the endpoint that was requested. Read from the header, the document
witness passes and `payTo` is equal, so the formula proposed in the thread (id witness, or document
witness with equal `payTo`) gives `alias`. The pair was reported in the thread as a `mismatch` under
either witness; that report compared the bodies. The gate is not a uniform one: `/current` and
`/forecast` answer with different documents.

## What the run has no capture for

Under these rules the run holds no capture where a trailing slash is the only difference, none with a
relative `resource.url`, no listed endpoint that declares a query, no v1 document without
`accepts[].resource`, no document witness that fails, and so no `mismatch` decided from the run alone.
The only two 402s with no readable document are ones the probe redacted before storing. The comparison
rules among these are pinned by `rule-vectors.json`, which is synthetic and says so.

## Counts of the whole run

`run-aggregates.json` has the counts of the 8,390 responses under the rules above. In short: 8,084
`identical`; 33 that differ in scheme only; 128 on the same host with another path, of which 3 name a
path the run also requested and 80 are a route template on one side; 94 on another host, 12 of them
the same name in punycode and Unicode; 51 not measured, 27 of which still carry `accepts[]` with a
`payTo`. Both checkers agree on every one of the 8,390.

The same file has the counts posted in the thread on 13 December. Those were computed reading the
document from the response body only, without the `PAYMENT-REQUIRED` header, and they are not the
counts above: 2,734 not measured there against 51 here. Of those 2,734, 2,697 carry a versioned
document with `accepts[]` and a `payTo` in the header. Read from the body, `/air` and `/current`
differ and the pair is a `mismatch`; read from the header it is not, as described above.

These are aggregates of the run. They cannot be recomputed from 23 captures; every response behind
them is a line of the same sealed run and can be published and checked against the same root.

## The seal

Agora402 chains every probe line by hash, closes each run with an RFC 9162 Merkle root over its
measurement lines, and timestamps the closing line with OpenTimestamps ([SPEC.md](../../SPEC.md)).

- `seal/lines.jsonl`: the history line of each capture, byte for byte, in the order of `sample.json`.
- `seal/proofs.json`: for each line, its leaf index and audit path; the tree size (14,372), the root
  `352948a0…7d710589` and the hash of the closing line, `be770a16…652dc9`.
- `seal/closing-line.json`, `seal/closing-be770a16.ots`, `seal/bitcoin-headers.json`: the closing
  line, its timestamp proof and the header of block 979917.

`check.mjs` and `check.py` check each stored object against its SHA-256, the line that names it, and
the line's path to the root. `verify-seal.mjs` checks the same with the repository's verifier, plus
that each line is canonical JSON and that the closing line is stamped in the Bitcoin block.

The lines and the stored objects use the probe's Spanish field names. The ones read here: `tipo`
(kind: `medicion`, a measurement, or `cierre`, a closing), `corrida` (run), `url`, `metodo` (request
method), `codigo_http` (status), `crudo_sha256` (SHA-256 of the stored 402), `crudo_tachado` (whether
the probe redacted it; false for every capture here), `raiz` (Merkle root), `mediciones` (how many
measurements the root covers). In a stored object, `payment_required` is the `PAYMENT-REQUIRED` value
as `fetch` returned it from `headers.get()`, and `cuerpo` is the body.

The captures are public responses of public servers to an unpaid request. Each was read before it was
included; none carries personal data or a credential.

## Live echoed-spelling witness (added after the run)

The sealed run has no clean echoed-spelling pair. `live-echo-witness/` adds one, reported in the PR 4563 thread by the gate's operator and reproduced independently by Agora402: `GET https://minia2a.uk/x402/x402-ip-info` and `GET https://minia2a.uk/x402/ip-info`, no payment. Both answer 402; the decoded `PAYMENT-REQUIRED` documents (sha256 in `witness.json`) differ in exactly one leaf, `resource.url`, which echoes the requested spelling. Same offer, so `alias`.

It is a live capture, not a sealed-run row: it has no inclusion proof and is not counted in `run-aggregates.json`. Reproduce it with `node live-echo-witness/reproduce.mjs`, which repeats the two GETs, decodes, flattens and diffs, so the claim is re-derived rather than matched against a frozen digest. `witness.json` keeps both request paths, the exact commands and the UTC capture time. The gate may change: a later difference means the evidence is stale, not wrong.

## Network map (`network-map.json`)

The `carrier_mismatch` counts compare offers as (`payTo`, amount, asset, network), with v1 network names mapped to CAIP-2 by `network-map.json` (`network-map/v1`, sha256 `0e037db4f997cf610075fdaa821f3f1e357749cf287474ce39976917872c35db`). The map is derived from the run itself: each v1 name is mapped to the CAIP-2 id it was paired with in the same 402 response, and names with no in-run pairing stay unmapped and are compared as literal strings. Changing the map can move the count. Without three of its entries, 56 rows move, so a result should always name the map version it used.
