# Changelog

All notable changes to `agora402-check` are documented here. Versions follow [Semantic Versioning](https://semver.org).

## 0.1.0 (first release)

- `check_before_paying(url, payment_required)` and `create_checker(mode=...)`: the Python port of `@agora402/check`, with the same decisions on the same recorded test vectors.
- `mode="offline"`: the signed list, verified with `cryptography` if installed or a pure-Python Ed25519 verifier (RFC 8032).
- Plain typed functions `check_x402_payment` and `find_x402_service`, plus `CHECK_TOOL` / `FIND_TOOL` with the same JSON Schemas as the JavaScript tools.
- Standard library only; `httpx` used when installed. Python 3.10+.
