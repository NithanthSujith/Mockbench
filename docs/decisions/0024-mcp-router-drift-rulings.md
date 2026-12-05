# 0024 — MCP router: whoami through auth.me, token check per tool call, loopback port
Status: accepted      Date: 2026-12-05

## Context
MCP-01's drift check left three questions that ADR 0023, AGENT-ACCESS and API-CONTRACT did not settle: how `whoami` learns the token's scopes, how a tool-time `401` reaches the client as a transport-level `401`, and which port the loopback client calls. nginx also dropped the port from `Host`, so `whoami` could not build a reachable `mockBaseUrl`.

## Decision
1. **`auth.me` carries the token.** `AuthState` gains an optional `token: { id, name, scopes, expiresAt }`, present only when `auth.me` is called with an API token and never with a session. The owner approved this over a custom `X-Mockbench-Token-Scopes` response header.
2. **The gate checks the token for `initialize` and `tools/call`.** Each such request makes one loopback `auth.me` call before the transport runs. An invalid token gets HTTP `401` with `WWW-Authenticate: Bearer`, and the result supplies the `tokenId` and `userId` for the one `plane: 'mcp'` log line. MCP-01 had said "only `initialize`". `tools/list` and notifications are not checked, because they reach nothing. A token revoked between the gate and a tool's own call still turns the response into `401`.
3. **Loopback goes to the port the MCP request arrived on** (`req.socket.localPort`), on `127.0.0.1` when `HOST` is a wildcard, else `HOST`. In production this equals `API_PORT`. Tests on an ephemeral port need no override.
4. **nginx passes `$http_host` for `/api/`**, so the API sees the port the client used. Nothing else in the API reads `Host`.
5. **The SDK's Node transport uses `@hono/node-server` internally** to adapt Node requests. Hono is never mounted and does not handle routing, so this is not a second HTTP framework in the sense of CLAUDE.md.

## Consequences
- `whoami` costs two loopback calls (`auth.me` at the gate, `system.instance` in the tool). Every other tool costs one extra `auth.me` per call, which is cheap at LAN scale.
- API-CONTRACT §2 (`AuthState`/`TokenInfo`) and the new §5 MCP record the surface.
- `apps/api` lists `zod` directly, at the version `api-contract` pins, because tool inputs are Zod objects.

## Revisit if
- Per-call `auth.me` shows up in latency: cache the identity per token for a few seconds.
- The SDK drops the Node adapter or starts making outbound calls.
