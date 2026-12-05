# 0023 — AI agent access: MCP endpoint, API tokens, scopes
Status: accepted      Date: 2026-12-04

## Context
The owner wants AI agents (Claude Code, Claude Desktop, Cursor and other MCP clients) to run Mockbench end to end:
- create projects and routes;
- add cases with any status code;
- edit schemas and settings;
- publish, deploy, and call the result.

Every one of those operations is already an endpoint in the registry. But:
- the only credential is a browser session cookie;
- the control plane demands a CSRF header;
- nothing describes the API in a form an agent can use as tools.

DESIGN.md and API-CONTRACT.md cover none of this. The LAN-only threat model in CLAUDE.md forbids outbound calls at runtime, so the server cannot call a model itself.

The full exposure matrix and tool catalog live in `docs/AGENT-ACCESS.md`. This ADR records the rulings behind it.

## Decision
1. **The AI is a client, never a component.** No chat panel in the web UI, and no model calls from the server. The agent runs on the user's machine and connects to Mockbench. Server runtime behaviour is unchanged: no outbound calls.
2. **MCP over streamable HTTP, served by the api process at `/api/v1/mcp`.**
   - Stateless mode, JSON responses, no server-sent event stream.
   - It lives under `/api`, so nginx and compose need no change.
   - It has its own Express router, middleware and error handler, like the two planes (ADR 0011).
   - It is a protocol endpoint, not a registry endpoint, so it is not in the OpenAPI document. API-CONTRACT gains §5 describing it.
   - A stdio package is deferred.
3. **Tools dispatch over loopback HTTP to the control plane and data plane, carrying the caller's token.**
   - The MCP module never imports control-plane or data-plane modules.
   - Access policies, validation, rate limits and error envelopes are therefore the ones the web UI gets, by construction.
   - The cost (one local HTTP hop per call) is irrelevant at LAN scale.
4. **Personal API tokens, sent as `Authorization: Bearer mbk_…`.**
   - Stored as an HMAC (keyed by `SESSION_SECRET`), like sessions (ADR 0003). Shown once when created.
   - A token belongs to a user. Its effective rights are **the user's workspace role ∩ the token's scopes**. A token never grants more than its user has.
   - Bearer requests are exempt from the `X-Mockbench-Client` CSRF header, because CSRF only concerns credentials the browser attaches automatically.
   - When a request carries an `Authorization` header, any cookie on it is ignored.
   - No OAuth in v1. Clients send a static header, which Claude Code supports with `--header`.
5. **Three scopes, declared per endpoint in the registry** (a new required field, `tokenScope`):
   - `read`: every read. Always on.
   - `draft`: create, edit and delete draft content, publish, import, flush the cache. On by default.
   - `deploy`: `deploy.create` only. **Off by default**, an explicit opt-in.
   - `none`: the endpoint is session-only, and a token gets `403 insufficient_scope`.
6. **Session-only (`tokenScope: none`), so never reachable by an agent:**
   - `auth.register`, `auth.login`, `auth.logout`, `auth.changePassword`;
   - `tokens.*`;
   - `members.add`, `members.update`, `members.remove`;
   - `workspaces.update`, `workspaces.delete`;
   - `projects.delete`, `versions.delete`.

   A token cannot mint, list or revoke tokens, so an agent can never escalate itself. Deletes that cascade or destroy history stay in the UI.
7. **Token lifetime:**
   - Expiry is chosen at creation from 30 days, 90 days (the default), 1 year, or never.
   - Each user may hold at most 20 active tokens.
   - `last_used_at` is updated at most once a minute.
   - All of a user's tokens are revoked by `reset-password` (AUTH-04) and by deactivation.
   - The control-plane rate limit (ADR 0019, 600/min) is keyed per token.
8. **Attribution.**
   - `versions.created_by_token_id` and `deployments.deployed_by_token_id` are nullable foreign keys with `ON DELETE SET NULL`.
   - `VersionSummary` and `Deployment` gain `viaToken: { id, name } | null`.
   - Every MCP tool call is logged through pino with `tokenId`, `userId`, tool name, outcome and duration.
9. **Destructive tools are annotated (`destructiveHint`) so the client asks the user first.** This applies to `deploy_version`, `delete_route`, `delete_case`, `delete_preset` and `create_workspace`. The annotation is a courtesy; the scope is the enforcement.
10. **`call_mock` takes a project slug and path, never a URL or host.** The server builds a loopback URL to its own data plane. It only calls the **deployed** version. Draft responses come from `preview_case`, which generates locally and makes no data-plane call.
11. **A stable address.** New env var `MOCKBENCH_HOSTNAME` (optional, e.g. `legion-pc.local`):
    - the setup scripts propose the machine's `<hostname>.local`;
    - `system.instance` returns it as `hostname`;
    - the "Connect an AI agent" panel shows a URL built from it first, and the current `window.location` second.
    - Nothing is baked at build time. Mockbench does not announce itself over mDNS; the host OS already does, and Docker's bridge network would block it.
12. **One new runtime dependency:** `@modelcontextprotocol/sdk` (MCP-01's Contract section).
13. **A coverage test** fails CI unless every registry endpoint is either mapped to a tool or listed in the exclusion table with a reason.

## Consequences
- **Contract amendment, made by the main session (AUTH-05):**
  - `tokens.list`, `tokens.create`, `tokens.revoke`. The endpoint count rises from 53 to 56.
  - New error `403 insufficient_scope`, with `details: [{ required: 'read' | 'draft' | 'deploy' | 'session' }]`.
  - `Authorization` added to §1.6, and the CSRF rule amended.
  - `viaToken` on `VersionSummary` and `Deployment`.
  - `hostname` on `system.instance`.
  - §5 MCP.
- **Database (main session):**
  - new table `api_tokens`;
  - two nullable foreign-key columns;
  - the `versions` immutability trigger must also allow the set-null clean-up of `created_by_token_id`.
- **`req.auth`** becomes `{ userId, sessionId: string | null, tokenId: string | null, scopes: Scope[] | null }`. Existing handlers read only `userId`.
- **DESIGN.md:**
  - route map gains `/account/tokens`;
  - env table gains `MOCKBENCH_HOSTNAME`;
  - threat model gains a paragraph on tokens.
- **TEAMS.md** gains an **Agent** team that owns `apps/api/src/mcp/`.
- Everything a human can do in a draft, an agent can do too, and as fast. The guardrails are the `deploy` scope, the destructive annotations and the session-only list above, not a slower agent.
- Every call from the MCP endpoint reaches the data plane from `127.0.0.1`. If `MOCK_RATE_LIMIT` is set, all agents on one server share one bucket.

## Revisit if
- A team needs tokens restricted to one workspace or project: add a nullable `workspace_id` to `api_tokens`.
- An MCP client used by the team cannot send static headers: add OAuth.
- Someone needs the MCP server without network access to Mockbench's port: publish a stdio package that reuses `apps/api/src/mcp/tools`.
- An in-app assistant is wanted: that reverses the no-outbound rule, so it needs a new ADR.
