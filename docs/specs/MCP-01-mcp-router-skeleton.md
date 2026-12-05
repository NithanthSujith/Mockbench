# MCP-01 — MCP router: transport, auth gate, loopback client, coverage

Status: done (one criterion awaits an owner check)
Phase: 6   Team: Core (mount in `app.ts`, dependency) + Agent (`apps/api/src/mcp/`)
Depends on: AUTH-05
Size: M

## Goal
`/api/v1/mcp` speaks MCP over streamable HTTP and authenticates with bearer tokens. It runs tools by calling the control plane over loopback with the caller's token, so every rule the web UI obeys applies to agents unchanged. This unit ships the frame and one tool (`whoami`). MCP-02 to MCP-04 fill in the rest. Rulings: ADR 0023 §2–3, §9–10, §13. Catalog: AGENT-ACCESS §6–§8.

## In scope
- **Dependency (main session):** `@modelcontextprotocol/sdk` in `apps/api`.
  - Drift check first: confirm the pinned version accepts Zod 4 schemas, or convert with `z.toJSONSchema`, and record which in *Implementation notes*.
  - Confirm it runs on Express 5 request and response objects.
- **Mount (main session, `app.ts`):** `app.use('/api/v1/mcp', mcpRouter(deps))`, registered **before** the control-plane router, so the control plane's CSRF and cookie middleware never see MCP requests.
- **Router, `apps/api/src/mcp/router.ts`:**
  - Stateless streamable HTTP (a new server and transport per request, JSON responses, no session id). `GET` and `DELETE` return `405`.
  - Middleware order: request id → bearer gate → transport → error handler.
  - **Bearer gate:** a request without `Authorization: Bearer` gets HTTP `401` with `WWW-Authenticate: Bearer`. Cookies are never read. Token validity is not checked here; the first loopback call surfaces it. The exception is `initialize`, which calls `auth.me` once so an invalid token fails at connect time.
- **Loopback client, `apps/api/src/mcp/client.ts`:**
  - `call(endpointId, input)` builds method, path and body from the **registry** entry (no hand-written paths).
  - It sends to `http://127.0.0.1:${config.port}/api/v1…`, forwarding `Authorization` and `X-Request-Id`.
  - It validates the response with the registry's response schema. (Amended by MCP-02: it then returns the JSON as sent, so key order matches REST.)
  - `callMock(slug, method, path, …)` exists for MCP-04.
  - The 10 s timeout is constant.
- **Tool frame, `apps/api/src/mcp/tool.ts`.** `defineTool({ name, title, description, input, annotations, endpoints, run })`, where `endpoints` lists the registry ids the tool reaches. It also provides:
  - **Error mapping (AGENT-ACCESS §8):** a non-2xx response becomes `isError: true`, `{ httpStatus, error, message, details }`. A loopback `401` becomes a transport-level `401`.
  - **Output cap:** 100 KB of serialised JSON. Past it the tool returns `{ truncated: true, hint }`.
  - **Logging:** one pino line per call `{ plane: 'mcp', tool, tokenId, userId, outcome, ms }`. Arguments are never logged.
  - **Project resolution:** a `project` input that is not a UUID resolves through `projects.getBySlug`.
- **`whoami` tool** (AGENT-ACCESS §6.1). Token info comes from a new internal header the API sets on bearer-authenticated responses (`X-Mockbench-Token-Scopes`), or from `auth.me` if AUTH-05 adds token info there. Pick one at the drift check and record it here.
- **Coverage test, `apps/api/src/mcp/__tests__/coverage.test.ts`:**
  - Every registry endpoint id is reached by at least one tool's `endpoints`, or is in `EXCLUDED` (`apps/api/src/mcp/excluded.ts`) with a reason string.
  - `EXCLUDED` equals AGENT-ACCESS §5.2 exactly.
  - No tool reaches an endpoint whose `tokenScope` is `none`.
  - The registered tool names equal the AGENT-ACCESS §6 list. This assertion is enabled once MCP-04 merges; until then it checks a subset.
- **API-CONTRACT §5 MCP** (main session): mount path, transport mode, authentication, error mapping, and a pointer to AGENT-ACCESS.

## Out of scope
- Every tool except `whoami` (MCP-02 to MCP-04).
- Resources and instructions (MCP-02).
- Prompts and end-to-end tests (MCP-05).
- Stdio transport and OAuth.

## Contract
- `POST /api/v1/mcp`: MCP streamable HTTP, stateless, bearer only.
- `defineTool` and the loopback `client` are the internal API that MCP-02 to MCP-04 build on.
- **New dependency:** `@modelcontextprotocol/sdk`.
- `apps/api/src/mcp/` never imports `modules/*` (lint rule `no-restricted-imports`, added by the main session).

## Acceptance criteria
- [x] An SDK client connecting with a valid token lists `whoami`, and calling it returns the user, workspaces with roles, token scopes and `server.version`.
- [x] No `Authorization` header gives `401` with `WWW-Authenticate: Bearer`. A revoked token fails at `initialize` with `401`.
- [x] A request carrying only a session cookie gets `401`.
- [x] `GET /api/v1/mcp` gives `405`.
- [x] A control-plane `403 insufficient_scope` surfaces as a tool error with `httpStatus: 403` and `details[0].required`.
- [x] Output over 100 KB returns `truncated: true`.
- [x] Each tool call logs exactly one `plane: 'mcp'` line containing `tokenId`. Its request id matches the control-plane log line of the loopback call.
- [x] The coverage test passes with `EXCLUDED` equal to AGENT-ACCESS §5.2, and fails when a registry endpoint is added without a mapping (a test with a fake registry entry).
- [x] Lint fails if `apps/api/src/mcp/` imports from `apps/api/src/modules/`.
- [ ] `docker compose up`: from another machine on the LAN, `claude mcp add --transport http … /api/v1/mcp --header …` connects through nginx (manual check, recorded in notes).

## Tests
In-process: start the app on an ephemeral port, connect with the SDK client. FND-09 database. Coverage test, error-mapping tests, cap test.

## Open questions
- ~~How `whoami` gets token scopes~~ Resolved: `auth.me` (owner, 2026-12-05; ADR 0024 §1).

## Implementation notes
- **SDK:** `@modelcontextprotocol/sdk` 1.32.2, pinned. It accepts Zod 4 schemas directly (peer `zod ^3.25 || ^4.0`; resolves to the workspace's 4.6.7), so no `z.toJSONSchema` conversion. `StreamableHTTPServerTransport` takes Express 5 `req`/`res` and the pre-parsed body; it adapts them through `@hono/node-server` internally (ADR 0024 §5). `apps/api` now lists `zod` 4.6.7 directly.
- **whoami → `auth.me`:** `AuthState.token?: TokenInfo`, only on token requests (API-CONTRACT §2, ADR 0024 §1).
- **Token check:** the gate calls `auth.me` for `initialize` **and** `tools/call`, not only `initialize`. That gives the transport-level `401` and the log line's `tokenId`/`userId` (ADR 0024 §2).
- **Loopback port:** the port the MCP request arrived on, not `config.port` (ADR 0024 §3).
- **nginx:** `/api/` now forwards `Host $http_host` so `mockBaseUrl` keeps the port (ADR 0024 §4).
- **Coverage while MCP-02 … MCP-04 are open:** endpoints whose §5.1 tools are not registered yet count as pending. The test also checks that §5.1 + §5.2 map every registry endpoint exactly once, and that each tool reaches only endpoints §5.1 assigns to it. The strict "all 36 tools registered" assertion switches on by itself when the catalog is complete.
- **Manual LAN check** (`claude mcp add` from another machine through nginx): not done yet; it needs the compose stack and a second machine.
