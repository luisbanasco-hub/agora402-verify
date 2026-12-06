# Test vectors

Real data, recorded on 2026-12-06. Nothing here was made up for the tests.

| File | What | Recorded from |
|---|---|---|
| `run-0a97b55a.jsonl.gz` | The first complete probe run: 9,632 measurement lines and its closing line, byte for byte | The probe's daily history file of 2026-12-06 |
| `closing-0a97b55a.ots` | The OpenTimestamps proof of that closing (hash `0a97b55a…45ce`), confirmed in Bitcoin block 979017 | The probe's seals; the same proof is in https://agora402.com/plaza/cierres.json |
| `bitcoin-headers.json` | The 80-byte header of block 979017 and its hash, so the tests run without network | https://blockstream.info/api/block/00000000000000000001c9915eeba86ebb8fe14abb0c49dfa9817a9b901f9cb8/header |
| `probe-history-srv_6wbb6ctjlossmjt6.json` | The answer of `GET /v1/sondeo/servicios/srv_6wbb6ctjlossmjt6`: two measurements, one in a confirmed closing and one in a closing still pending at the time | https://agora402.com |
| `signed-list.json.gz` | The answer of `GET /v1/lista-firmada`: 5,249 rows, valid from 2026-12-06T15:42:53Z to 2026-12-07T15:42:53Z | https://agora402.com |
| `did.json` | The published key that signed it | https://agora402.com/.well-known/did.json |

The tests in `../test/vectors.test.mjs` check that each one verifies, and that changing a single
byte of any of them does not.
