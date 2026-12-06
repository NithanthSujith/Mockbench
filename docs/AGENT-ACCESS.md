# Mockbench — AI agent access (MCP)

Status: **accepted** (ADR 0023, 2026-12-04). Units: AUTH-05, AUTH-06, MCP-01 … MCP-05 (PLAN.md §10).

This document is the source of truth for what an AI agent may do in Mockbench and through which tools. It relates to the MCP specs the way `API-CONTRACT.md` relates to the slice specs. Change it only from the main session, together with the coverage test's exclusion list (MCP-01).

---

## 1. Goal

Any MCP client can drive a Mockbench server on the LAN with a personal token, under the same rules as a human editor:
- create projects, routes and cases with any status code;
- build schemas from examples and change settings;
- publish, deploy and roll back;
- call the deployed mocks and read the request log.

Clients include Claude Code, Claude Desktop and Cursor.

## 2. Principles

1. **The AI is a client, never a component.** The server makes no model calls and no outbound calls. The LAN-only threat model is unchanged.
2. **No new powers.** Rights = the user's workspace role ∩ the token's scopes. Every tool runs through the real control plane: the same Zod validation, access policies, rate limits and error envelope.
3. **The server enforces limits; the client only advises.** Token scopes are enforcement. MCP annotations (`destructiveHint`) only make the client ask the user first.
4. **Drafts are free, deploys are deliberate.** Draft edits and publishing are invisible to consumers. Deploying is the only action they can see, and it has its own scope, off by default.
5. **Identity, access and history-destroying deletes stay human.**

## 3. Architecture

```
MCP client ──HTTP + Authorization: Bearer mbk_…──▶ web (nginx, proxies /api) ──▶ api process
                                                                         │
     ┌───────────────────────────────────────────────────────────────────┤
     │ /api/v1/mcp   MCP router (apps/api/src/mcp)   stateless streamable HTTP, JSON responses
     │     └─ each tool = loopback HTTP to 127.0.0.1:$PORT with the caller's Authorization
     │            ├─▶ /api/v1/*        control plane (unchanged handlers)
     │            └─▶ /mock/:slug/*    data plane (call_mock only)
     │ /api/v1/*     control plane: cookie sessions or bearer tokens
     │ /mock/:slug/* data plane: unauthenticated, unchanged
     └───────────────────────────────────────────────────────────────────
```

- The MCP router has its own middleware: request id → bearer auth (rejects cookies) → MCP transport → error handler. It never imports control-plane or data-plane modules (ADR 0011). It imports only `packages/api-contract`, `packages/schema-core` and `apps/api/src/{http,config}`.
- **Why loopback.** Any rule that holds for the web UI holds for the agent automatically. The MCP layer is a typed API client, so it can later be lifted into a stdio package unchanged.
- **Request correlation.** The loopback call forwards `X-Request-Id`, so one agent action can be traced across MCP, control-plane and data-plane logs.

## 4. Authentication and scopes

### 4.1 Tokens

| Aspect | Rule |
|---|---|
| Format | `mbk_` + 32 random bytes, base64url (47 characters). The first 12 characters are stored as `prefix` so the UI can identify a token |
| Storage | `api_tokens(id, user_id, name, prefix, token_hash, scopes text[], expires_at, last_used_at, revoked_at, created_at)`. The hash is an HMAC-SHA-256 keyed by `SESSION_SECRET` |
| Shown | Once, in the `tokens.create` response |
| Expiry | Chosen at creation: 30, 90 (default) or 365 days, or never |
| Limit | 20 active (unrevoked, unexpired) tokens per user. Going over gives `409 token_limit` |
| Revocation | `tokens.revoke`. Also revoked: all of the user's tokens when AUTH-04 resets the password or the account is deactivated |
| Header | `Authorization: Bearer <token>`. If present, cookies on the request are ignored |
| CSRF | Bearer requests are exempt from `X-Mockbench-Client` |
| Failure | Unknown, revoked or expired token gives `401 unauthenticated` with `WWW-Authenticate: Bearer` |
| Rate limit | 600/min per token (ADR 0019 value, keyed by token id) |
| `last_used_at` | Updated at most once a minute |

### 4.2 Scopes

| Scope | Grants | Default |
|---|---|---|
| `read` | Every endpoint marked `tokenScope: 'read'` | Always on (cannot be unticked) |
| `draft` | Endpoints marked `'draft'`: create, edit and delete draft content, publish, import, flush the cache, create a workspace | On |
| `deploy` | Endpoints marked `'deploy'`: `deploy.create` (deploy and rollback) | **Off** |

Scopes are not cumulative by rank: `deploy` without `draft` is allowed, so a "release-only" token is possible. A request whose token lacks the endpoint's scope gets `403 insufficient_scope`, with `details: [{ required }]` (the envelope's `details` is always an array). The role check still runs as well, so an editor-scope token held by a viewer still gets `403 forbidden`.

## 5. Exposure matrix: every endpoint

Legend: **Tool** is the MCP tool that reaches the endpoint. ⚠ means the tool carries `destructiveHint`, so the client confirms. 🔒 means a non-default scope is required.

### 5.1 Exposed

| Endpoint | `tokenScope` | Tool(s) |
|---|---|---|
| `system.instance` | read | `whoami` |
| `auth.me` | read | `whoami` |
| `workspaces.list` | read | `list_workspaces` |
| `workspaces.get` | read | `list_workspaces` (single fetch by id) |
| `workspaces.create` | draft | `create_workspace` ⚠ |
| `members.list` | read | `list_members` |
| `projects.list` | read | `list_projects` |
| `projects.get` | read | `get_project_overview`, `preview_schema`, `preview_case` |
| `projects.getBySlug` | read | `get_project_overview`, `preview_schema` |
| `projects.create` | draft | `create_project` |
| `projects.update` | draft | `update_project` |
| `projects.export` | read | `export_project` |
| `projects.import` | draft | `import_project` |
| `presets.list` | read | `list_presets`, `preview_schema`, `preview_case` |
| `presets.create` | draft | `create_preset` |
| `presets.update` | draft | `update_preset` |
| `presets.delete` | draft | `delete_preset` ⚠ |
| `routes.list` | read | `get_project_overview` |
| `routes.get` | read | `get_route`, `preview_case` (the case's project) |
| `routes.create` | draft | `create_route` |
| `routes.update` | draft | `update_route` |
| `routes.duplicate` | draft | `duplicate_route` |
| `routes.delete` | draft | `delete_route` ⚠ |
| `cases.list` | read | `get_route` |
| `cases.get` | read | `get_case`, `preview_case` |
| `cases.create` | draft | `create_case` |
| `cases.update` | draft | `update_case` |
| `cases.setDefault` | draft | `set_default_case` |
| `cases.delete` | draft | `delete_case` ⚠ |
| `schema.infer` | read | `infer_schema`, `create_case` / `update_case` (`example` input) |
| `schema.preview` | read | `preview_schema`, `preview_case` |
| `versions.list` | read | `list_versions` |
| `versions.get` | read | `get_version` |
| `versions.diff` | read | `diff_versions` |
| `versions.publish` | draft | `publish_version` |
| `deploy.create` | deploy 🔒 | `deploy_version` ⚠ |
| `deployments.list` | read | `list_deployments`, `get_project_overview` |
| `cache.flush` | draft | `flush_cache` |
| `requests.list` | read | `list_requests` |

`schema.infer` and `schema.preview` are stateless, so they need only `read`.

### 5.2 Not exposed (the coverage test's exclusion list)

| Endpoint | `tokenScope` | Reason |
|---|---|---|
| `system.healthz`, `system.readyz` | read | Infrastructure probes, not useful to an agent. Reachable with a token, but no tool |
| `system.openapi` | read | The tools replace it. Reachable, no tool |
| `auth.register` | none | Creates identities: human only |
| `auth.login`, `auth.logout` | none | Credentials: human only. Agents use tokens |
| `auth.changePassword` | none | Credentials |
| `tokens.list`, `tokens.create`, `tokens.revoke` | none | An agent must never mint or widen its own access |
| `members.add`, `members.update`, `members.remove` | none | Access control is a privilege change |
| `workspaces.update`, `workspaces.delete` | none | Ownership boundary |
| `projects.delete` | none | Cascades versions, deployments and logs, and can't be undone. Done in the UI |
| `versions.delete` | none | Destroys history and rollback targets |

`none` blocks the endpoint even for a direct REST call with a token, not just through MCP.

### 5.3 Outside the registry

| Capability | Exposed? | How |
|---|---|---|
| Call the data plane | Yes | `call_mock`: loopback to `/mock/:slug/*` only, never an arbitrary URL |
| Server config, env, logs, database | No | Nothing reaches them |
| Arbitrary HTTP fetch | No | No tool takes a URL or host |

## 6. Tool catalog (36 tools)

Conventions:
- **Inputs** reuse the registry's Zod schemas (path params, query and body merged into one object). Anything named `project` accepts a slug or a UUID; the tool resolves a slug through `projects.getBySlug`.
- **Outputs** are a JSON text content block plus `structuredContent`, in the registry's response shape unless stated otherwise. The output cap is 100 KB; past it the tool returns `{ truncated: true, … }` with a hint on how to narrow the request.
- **Errors:** a non-2xx loopback response becomes `isError: true`, with the `{ error, message, details }` envelope verbatim, so the agent can correct itself (§8).
- **Annotations:** every tool has `openWorldHint: false`. Read tools have `readOnlyHint: true`.

### 6.1 Discovery (read)

| Tool | Input | Output / behaviour |
|---|---|---|
| `whoami` | — | `{ user, workspaces[] (with role), token: { name, scopes, expiresAt }, server: { version, hostname, setupHints[] }, mockBaseUrl }`. Call first: it tells the agent what it is allowed to do. `mockBaseUrl` uses `MOCKBENCH_HOSTNAME` when set, otherwise the Host header of the MCP request. `setupHints` (OPS-01) lists what the operator could fix, each with the host command that fixes it; today only "`MOCKBENCH_HOSTNAME` is not set" (`setup.sh --set MOCKBENCH_HOSTNAME=<name>.local`, see `mockbench://docs/configuration`); empty otherwise. Built from `system.instance`, so no setting crosses the API |
| `list_workspaces` | `workspaceId?` | All the caller's workspaces, or one |
| `list_members` | `workspaceId` | `members.list` |
| `list_projects` | `workspaceId`, `limit?`, `cursor?` | `projects.list` |
| `get_project_overview` | `project` | **Composite:** the project (settings, components, active version), every route with case summaries, the latest deployment and `mockBaseUrl`. One call instead of N+1 |
| `get_route` | `routeId` | The route plus its full cases, schemas included |
| `get_case` | `caseId` | `cases.get` |
| `list_presets` | `project` | `presets.list` |
| `export_project` | `project` | `projects.export` document (draft only) |

### 6.2 Projects and workspaces (draft)

| Tool | Input | Notes |
|---|---|---|
| `create_project` | `workspaceId`, `name`, `slug`, `description?`, `settings?` | `409 slug_taken`, `422 slug_reserved` returned as is |
| `update_project` | `project`, `name?`, `description?`, `settings?`, `components?` | The description says settings and components affect the **next publish** only |
| `import_project` | `workspaceId`, `document`, `slug?`, `name?` | `projects.import` |
| `create_workspace` ⚠ | `name`, `slug?` | Rarely what the agent means; annotated so the user confirms |

### 6.3 Routes and cases (draft)

| Tool | Input | Notes |
|---|---|---|
| `create_route` | `project`, `method`, `path`, `description?` | Returns the route, including the auto-created default case `OK` (200) |
| `update_route` | `routeId`, `method?`, `path?`, `description?` | `409 route_conflict` details name the clashing route |
| `duplicate_route` | `routeId`, `method?`, `path?` | Deep copy |
| `delete_route` ⚠ | `routeId` | Draft only; published versions keep it |
| `create_case` | `routeId`, `name`, `statusCode`, **either** `schema` **or** `example`, `headers?`, `delayMs?`, `isDefault?` | With `example` (any JSON value), the tool calls `schema.infer` first and stores the inferred schema. The result includes inference `warnings`. Giving both, or `example` with status 204, is an input error. **This is the main way agents write schemas** |
| `update_case` | `caseId`, `name?`, `statusCode?`, `schema?` \| `example?`, `headers?`, `delayMs?` | Same `example` shortcut |
| `set_default_case` | `caseId` | `idempotentHint: true` |
| `delete_case` ⚠ | `caseId` | `409 case_is_default` explains how to recover |

### 6.4 Schemas and presets

| Tool | Input | Notes |
|---|---|---|
| `infer_schema` | `sample` | `schema.infer`; read only |
| `preview_schema` | `project?`, `schema` | Previews an unsaved schema. With `project`, applies its settings, components and enabled presets |
| `preview_case` | `caseId` | **Composite:** loads the case, its route (for the project id), the project's settings, components and presets, then calls `schema.preview`. Returns `{ statusCode, headers, body }`, exactly what the case **would** return once published and deployed |
| `create_preset` | `project`, `name`, `rules`, `isEnabled?`, `priority?` | |
| `update_preset` | `presetId`, … | |
| `delete_preset` ⚠ | `presetId` | |

### 6.5 Release

| Tool | Input | Notes |
|---|---|---|
| `publish_version` | `project`, `label?`, `notes?` | Never deploys. Returns the version summary, without `snapshot`, so a large project's result keeps its id under the output cap. `publish_invalid` and `baked_too_large` details come back verbatim, so the agent fixes the named cases and retries |
| `list_versions` | `project`, `limit?`, `cursor?` | |
| `get_version` | `versionId`, `includeSnapshot?=false` | Summary by default. The snapshot is subject to the output cap |
| `diff_versions` | `fromId`, `toId` | Recommended before deploying |
| `deploy_version` ⚠🔒 | `project`, `versionId` | Deploy **and** rollback. Needs the `deploy` scope. The tool description tells the agent to name the version and summarise the diff for the user before calling it |
| `list_deployments` | `project`, `limit?`, `cursor?` | |
| `flush_cache` | `project` | `idempotentHint: true` |

### 6.6 Testing

| Tool | Input | Notes |
|---|---|---|
| `call_mock` | `project` (slug), `method`, `path`, `query?`, `headers?`, `body?`, `case?`, `status?` | Loopback request to `/mock/<slug><path>`. `case` becomes `X-Mock-Case` and `status` becomes `X-Mock-Status`. Returns `{ status, headers, body, durationMs, mockError }`, with `body` parsed when it is JSON and truncated at 64 KB. **Hits only the deployed version.** `path` must start with `/` and may not contain `..` or a scheme. Logged in the request log like any call |
| `list_requests` | `project`, `status?`, `method?`, `path?`, `since?`, `mockError?`, `limit?`, `cursor?` | `requests.list` |

Total: 9 + 4 + 8 + 6 + 7 + 2 = **36 tools**. The coverage test pins this exact list (MCP-01). Adding or removing a tool means changing this section in the same commit.

## 7. Resources, instructions, prompts

### 7.1 Server instructions (sent when the client connects)

Hand-written in `apps/api/src/mcp/instructions.md`, at most about 350 words. Covers:
- **The model:** draft → `publish_version` (immutable, invisible) → `deploy_version` (visible to everyone on the LAN).
- **Start** with `whoami`, then `get_project_overview`.
- **Prefer `example` over hand-written MockSchema.** Read `mockbench://docs/mock-schema` before writing one by hand.
- **Verify** drafts with `preview_case`, and with `call_mock` after deploying.
- **Never deploy** without the user's explicit go-ahead. Say which version, and summarise `diff_versions`.
- **On a 422,** read `details` and fix exactly the named cases.
- **Server settings** (OPS-01) are changed on the Mockbench host with `setup.sh --set`; no tool changes them; read `mockbench://docs/configuration`.

### 7.2 Resources

| URI | Content | Freshness guard |
|---|---|---|
| `mockbench://docs/mock-schema` | MockSchema reference: envelope, every node type and attribute, `ref`/components, limits, unknown keys preserved | Test: every node type exported by `schema-core` is mentioned |
| `mockbench://docs/workflow` | Draft, version, deploy; case selection order (API-CONTRACT §4.2); `204` behaviour; settings `mode`/`indexing`/`cors`/`defaultDelayMs` | Test: every `ProjectSettings` key is mentioned |
| `mockbench://docs/presets` | Rule syntax (`match.key/path/type`, `value`/`values`/`pattern`, `{n}`, `{n:0N}`, `{key}`) with examples | Test: the examples validate with the `schema-core` preset validator |
| `mockbench://docs/configuration` | Server settings (OPS-01): every `.env.example` setting with its type, default and meaning, and how to change one on the host (`setup.sh --list/--get/--set`, then restart). Documentation only, never this server's values | Generated from `.env.example` by `pnpm config:docs` and checked in (ADR 0026). Test: the file equals a regeneration; every key appears with its type and default; read through MCP on a server booted with a distinctive secret and hostname, it contains neither |
| `mockbench://projects/{slug}` | Same payload as `get_project_overview` | n/a (live) |

### 7.3 Prompts (MCP-05)

| Prompt | Arguments | Produces |
|---|---|---|
| `scaffold_api` | `description`, `project?` | A plan, then calls: routes plus `OK` and the typical error cases (400/404/422/500) built from examples, a preview of each, then a publish. Asks before deploying |
| `add_error_cases` | `routeId` | Adds the standard error cases to one route |

## 8. Errors

| Situation | What the agent sees |
|---|---|
| Control-plane 4xx/5xx | `isError: true`, the envelope verbatim, plus `httpStatus` |
| Scope missing | `403 insufficient_scope`, `details: [{ required: 'deploy' }]`. The tool text tells the agent to ask the user for a token with that scope |
| Token invalid or expired | HTTP 401 at the transport level with `WWW-Authenticate: Bearer`, so the client prompts for re-authentication |
| Rate limited | `429 rate_limited` with `retryAfterSeconds` |
| Tool input invalid (before any loopback) | MCP input validation error listing the Zod issues |
| Output over the cap | Success with `truncated: true` and a narrowing hint |

## 9. Safety summary

| Risk | Mitigation |
|---|---|
| Agent deploys something broken | `deploy` scope off by default, `destructiveHint`, instructions require consent and a diff, rollback is one call |
| Agent deletes work | Only draft deletes are reachable, each annotated. Published versions keep the content. Project and version deletes are session-only |
| Agent escalates its access | `tokens.*` and `members.*` writes are session-only. A token never exceeds its user's role |
| Runaway loop | Per-token 600/min, schema-core depth and node limits, 64 MiB bake cap, output caps |
| Token leak | Shown once, hashed, revocable, expiring, `last_used_at` visible, `mbk_` prefix for secret scanners |
| Request forgery from inside the server | No tool takes a URL. `call_mock` builds the loopback URL from slug and path |
| Agent and human edit the same draft | Last write wins (as with two humans). The web UI refetches on focus. Live sync is out of scope |
| "Who did this?" | `viaToken` on versions and deployments, plus a pino line per tool call |
| Exposure beyond the LAN | Unchanged: the data plane has no auth; tokens do not make the server internet-safe. The README says so |

## 10. Connecting

The **"Connect an AI agent"** panel (AUTH-06), at `/account/tokens`, shows:

```
claude mcp add --transport http mockbench http://<MOCKBENCH_HOSTNAME>:<port>/api/v1/mcp \
  --header "Authorization: Bearer <token>"
```

- The `.local` hostname URL comes first; the URL from `window.location` comes second.
- `<token>` is filled in only right after creation (the one time it is visible). Otherwise it shows `mbk_…` as a placeholder.
- A JSON snippet for clients that read `mcpServers` is also shown.

Setup scripts (`setup.sh`, `setup.ps1`) propose `<hostname>.local` for `MOCKBENCH_HOSTNAME`. The README gains a "Stable address" section: the `.local` name, a DHCP reservation for a permanent box, and the fallback panel.

## 11. Units

| ID | Unit | Depends on | Size | Owner |
|---|---|---|---|---|
| AUTH-05 | API tokens: table, bearer auth, scopes in registry + enforcement, `tokens.*`, attribution, `hostname`, contract docs | — | L | Core (main session) |
| AUTH-06 | Tokens screen + "Connect an AI agent" panel; setup scripts' hostname prompt | AUTH-05 | M | Core (route tree, setup scripts) + Auth |
| MCP-01 | MCP router: transport, bearer gate, loopback client, error mapping, caps, logging, coverage test | AUTH-05 | M | Core (mount, dependency) + Agent |
| MCP-02 | Discovery tools, resources, server instructions | MCP-01 | M | Agent |
| MCP-03 | Authoring tools: projects, routes, cases with `example`, presets, schema | MCP-01 | M | Agent |
| MCP-04 | Release and testing tools: publish, versions, deploy, cache, `call_mock`, `list_requests` | MCP-01 | M | Agent |
| MCP-05 | End-to-end agent scenario in CI, prompts, README "Use with an AI agent" | MCP-02, MCP-03, MCP-04, AUTH-06 | M | Core |

Order: AUTH-05 → (AUTH-06 ∥ MCP-01) → (MCP-02 ∥ MCP-03 ∥ MCP-04) → MCP-05.

## 12. Out of scope (v1)

- An in-app chat or assistant.
- Server-side model calls.
- OAuth for MCP.
- A stdio package.
- Workspace- or project-restricted tokens.
- Live sync between agent edits and an open editor.
- mDNS advertising from the container.
- Agent access to project or version deletion, membership, or tokens.
