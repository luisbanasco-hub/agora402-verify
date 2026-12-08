# Changelog

All notable changes to `@agora402/langchain` are documented here. Versions follow [Semantic Versioning](https://semver.org).

## 0.1.0 (first release)

- `agora402Tools(options)`: `check_x402_payment` and `find_x402_service` as LangChain JS tools (`@langchain/core` 1.x), answering `content_and_artifact`.
- `checkX402PaymentTool(options)` and `findX402ServiceTool(options)` for one tool at a time.
- All `@agora402/check` options, including `mode: 'offline'`.
- ESM and CommonJS builds with types; Node 20+.
