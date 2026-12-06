# @mockbench/api

## 0.1.1

### Patch Changes

- 447d597: OPS-01: agent-friendly configuration. `.env.example` is now a typed settings catalog, and
  `scripts/setup.sh --list / --get / --set` (`setup.ps1 -List / -Get / -Set`) show and change single
  settings with validation. New MCP resource `mockbench://docs/configuration`; `whoami` returns
  `server.setupHints`, which says how to set `MOCKBENCH_HOSTNAME` when it is unset. New root
  `AGENTS.md` for operating Mockbench.
- The server reports its real version: `whoami`, the MCP server info and `GET /api/v1/instance` said `0.0.0` because the packages were never versioned. A test now keeps it from coming back.
- @mockbench/api-contract@0.1.1
  - @mockbench/schema-core@0.1.1

## 0.1.0

### Minor Changes

- 5a09bff: Personal API tokens (ADR 0023). Create one with `POST /api/v1/tokens` and call the control plane with `Authorization: Bearer mbk_…`, for scripts and AI agents. Each token holds scopes:

  - `read` is always on;
  - `draft` is on by default;
  - `deploy` is off by default.

  Login, tokens, membership changes and destructive deletes stay session-only.

  Also in this release:

  - Versions and deployments record the token that made them (`viaToken`).
  - The new `MOCKBENCH_HOSTNAME` setting gives agents a stable `.local` address.

- d7462be: Publishing a version whose baked responses total more than 64 MiB now fails with `422 baked_too_large`, listing the 10 largest cases; the Publish dialog shows them with their sizes (RUN-14).
- f54ffd2: Add `dist/reset-password.js` to the api image: an operator can reset any user's password from the host with `docker compose exec api node dist/reset-password.js <email>` (AUTH-04).
- 33ec5f1: AI agents can now build a draft over MCP: create and update projects, import one, create a workspace, and add, change, duplicate or delete routes, cases and presets. `create_case` and `update_case` take a plain JSON `example` and infer the schema from it. `infer_schema`, `preview_schema` and `preview_case` show what a schema or saved case will return, with the project's settings and enabled presets applied, before anything is published. Deletes and `create_workspace` are marked destructive, so the agent's client asks before running them.
- 4b81e5d: AI agents can now explore Mockbench over MCP. Eight read-only tools: `list_workspaces`, `list_members`, `list_projects`, `get_project_overview` (a project, all its routes and cases, the latest deployment and its mock URL, in one call), `get_route`, `get_case`, `list_presets` and `export_project`.

  The server also sends agents short instructions when they connect. Three reference documents are readable as MCP resources: `mockbench://docs/mock-schema`, `mockbench://docs/workflow` and `mockbench://docs/presets`. Every project is readable as `mockbench://projects/<slug>`.

- ae0614b: Two MCP prompts for AI agents: `scaffold_api` plans and builds routes with OK and error cases from a description, and `add_error_cases` adds the standard 400, 404, 422 and 500 cases to one route. Both preview each case and ask before deploying. The README and the new "Use with an AI agent" guide explain how to connect Claude Code with a token.
- ed4b785: AI agents can now release and test over MCP: publish a version, list and compare versions, deploy or roll back (only with a token that has the `deploy` scope, and the client asks first), flush the mock cache, call the deployed mock with `call_mock`, and read the request log. `call_mock` only reaches `/mock/<slug>/` on this server and never forwards `Host`, `Authorization` or `Cookie`.
- aa60f6e: AI agents can connect over MCP (ADR 0023). `POST /api/v1/mcp` speaks stateless streamable HTTP and authenticates with a personal API token (`Authorization: Bearer mbk_…`). This release has one tool, `whoami`; the rest of the catalog follows.

  `GET /api/v1/auth/me` called with an API token now also returns `token: { id, name, scopes, expiresAt }`.

### Patch Changes

- c03c2ed: The request log now stores a query parameter or header named `__proto__` like any other key; it used to be dropped. Email detection during schema inference runs in linear time on any input, and no longer treats a domain with an empty label (`a@b..co`) as an email.
- 2e66c66: `pnpm dev` now starts the API. The dev entry imported the server module, which only started itself when it was the entry file.
- Updated dependencies [5a09bff]
- Updated dependencies [c03c2ed]
- Updated dependencies [aa60f6e]
  - @mockbench/api-contract@0.1.0
  - @mockbench/schema-core@0.1.0
