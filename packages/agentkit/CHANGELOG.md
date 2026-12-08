# Changelog

All notable changes to `@agora402/agentkit` are documented here. Versions follow [Semantic Versioning](https://semver.org).

## 0.1.0 (first release)

- `agora402ActionProvider({ x402: x402ActionProvider() })`: wraps AgentKit's x402 provider (`@coinbase/agentkit` 0.10) so its paying actions run only after the check; `no` returns `payment_blocked_by_agora402` and nothing is paid.
- `blockOnReview`, `onCheck(check, action)` and `probeFetch` options.
- The actions `check_x402_payment` and `find_x402_service`.
- All `@agora402/check` options, including `mode: 'offline'`.
- ESM and CommonJS builds with types; Node 20+.
