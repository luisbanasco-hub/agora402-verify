# Changelog

All notable changes to `@agora402/check` are documented here. Versions follow [Semantic Versioning](https://semver.org).

## 0.1.0 (first release)

- `checkBeforePaying(url, paymentRequired, options)`: `no`, `review` or `yes` for an x402 `402` (v1 or v2: JSON body, text or the `PAYMENT-REQUIRED` header), with the reasons.
- `withPaymentCheck(fetch)` and `withPaymentCheckAxios(axios)`: guards for x402-fetch, @x402/fetch and x402-axios that throw `PaymentBlocked` before anything is signed.
- `mode: 'offline'`: checks against Agora402's signed list (Ed25519, pinned key, 24-hour validity, RFC 9162 Merkle root), downloaded once a day.
- Falls back to the signed list when Agora402 answers `429` or `402`; never `yes` without an answer.
- Framework-agnostic tools `check_x402_payment` and `find_x402_service` (`CHECK_TOOL`, `FIND_TOOL`, `runCheckTool`, `runFindTool`) used by the adapters.
- ESM and CommonJS builds with types; zero runtime dependencies; Node 20+, Deno, Bun, browsers and edge.
