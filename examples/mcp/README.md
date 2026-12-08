# Agora402 from any MCP client

Agora402 is a remote MCP server (Streamable HTTP, `com.agora402/agora402` in the official MCP registry). This client makes the same calls an agent makes, with no SDK and no dependencies (Node 18+): `initialize`, `tools/list`, then `should_i_pay` or `search_services`. It never pays, signs or holds a key.

```sh
X402_URL=https://<an x402 endpoint> node client.mjs      # should_i_pay: should I pay this 402?
QUERY="weather forecast" node client.mjs                  # search_services: search the catalog
```

`X402_PAYMENT_REQUIRED` passes a 402 you already have (otherwise one unpaid GET reads it); `AGORA402_URL` changes the server. Exit code when checking: `0` `yes`, `1` `no`, `2` `review`.

To give the tools to Claude, Cursor or any MCP host instead, add the server to its config and tell the agent to call `should_i_pay` with the URL and the 402 before paying, and not to pay on `no`:

```json
{ "mcpServers": { "agora402": { "type": "http", "url": "https://agora402.com/mcp" } } }
```

Tested against the real MCP handler of a local Agora402 with recorded data. More: [examples](../).
