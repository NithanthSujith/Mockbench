# MCP-02 — Discovery tools, resources and server instructions

Status: in review (main-session/MCP-02)
Phase: 6   Team: Agent
Depends on: MCP-01
Size: M

## Goal
An agent can find out what exists and learn the domain (MockSchema, the draft/publish/deploy model, presets) without guessing. Catalog: AGENT-ACCESS §6.1 and §7.1–7.2.

## In scope
- **Tools** (all `readOnlyHint: true`), each declared with its registry `endpoints`:
  - `list_workspaces`, `list_members`, `list_projects`;
  - `get_project_overview` (composite of `projects.get`/`getBySlug`, `routes.list` and `deployments.list` with limit 1, plus `mockBaseUrl`);
  - `get_route` (`routes.get` + `cases.list`);
  - `get_case`, `list_presets`, `export_project`.
- **`mockBaseUrl`:** `http://<MOCKBENCH_HOSTNAME or the MCP request's Host>/mock/<slug>`. This is server-side and not the frontend, so it reads the request's own Host header and never a constant.
- **Server instructions:** `apps/api/src/mcp/instructions.md`, at most 350 words, covering every bullet of AGENT-ACCESS §7.1. Sent as the MCP `instructions` field.
- **Resources:**
  - `mockbench://docs/mock-schema`, `mockbench://docs/workflow`, `mockbench://docs/presets`: markdown in `apps/api/src/mcp/resources/`, written from DESIGN.md and API-CONTRACT §4.2;
  - `mockbench://projects/{slug}`: a resource template returning the `get_project_overview` payload.
- **Freshness tests** (AGENT-ACCESS §7.2):
  - every node type exported by `schema-core` appears in `mock-schema.md`;
  - every `ProjectSettings` key appears in `workflow.md`;
  - every fenced JSON example in `presets.md` passes the `schema-core` preset validator.

## Out of scope
Authoring and release tools; prompts.

## Contract
Tool names and inputs exactly as in AGENT-ACCESS §6.1. Resource URIs as in §7.2. No new dependency.

## Acceptance criteria
- [x] `get_project_overview` accepts a slug or a UUID. For a seeded project with 3 routes and 2 cases each, it makes 3 loopback calls at most, never N+1.
- [x] `get_project_overview` for a project in a workspace the user doesn't belong to returns `404 not_found`, exactly as REST does.
- [x] `export_project` output equals `GET /projects/:id/export` byte for byte (before the output cap).
- [x] `list_projects` passes `cursor` and `nextCursor` through.
- [x] A client sees the instructions on `initialize`, and the instructions are at most 350 words (test).
- [x] The three freshness tests pass, and each fails when its subject changes (shown by mutating a fixture).
- [x] Reading `mockbench://projects/demo` returns the same JSON as `get_project_overview { project: "demo" }`.

## Tests
SDK client against the in-process app (MCP-01 harness), demo seed data (RUN-11).

## Implementation notes
- `get_project_overview` returns `{ project, routes, latestDeployment, mockBaseUrl }`. It makes 3 loopback calls: the project by slug (`projects.getBySlug`) or by id (`projects.get`), then `routes.list` and `deployments.list?limit=1` in parallel. It counts no `system.instance` call: `mockBaseUrl` reads `MOCKBENCH_HOSTNAME` from config. The gate's `auth.me` is per request, not per tool, and is not counted.
- `get_route` returns the route with `cases` replaced by the full cases from `cases.list`.
- `export_project` byte for byte: the loopback client validated each 2xx with the registry schema and returned Zod's output, which rebuilds objects in schema key order. It now validates, then returns the JSON as sent, so every tool shows what REST returns. No response schema transforms values. The MCP-01 spec is amended.
- The docs live in `apps/api/src/mcp/{instructions.md,resources/}`. `build.mjs` copies them next to the bundle (like the migrations), and the build test checks that they ship.
- Reading a project resource the caller cannot see is JSON-RPC error `-32002` (resource not found), carrying the REST envelope and `httpStatus` in `data`. A revoked token turns the response into HTTP 401, as for tools (ADR 0024 §2).
- The instructions name tools that MCP-03 and MCP-04 add (`preview_case`, `call_mock`, `publish_version`, `deploy_version`, `diff_versions`, and the `example` shortcut). Until those merge, an agent can read about them but not call them.

## Open questions
None.
