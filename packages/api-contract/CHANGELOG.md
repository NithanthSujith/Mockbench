# @mockbench/api-contract

## 0.1.1

### Patch Changes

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

- aa60f6e: AI agents can connect over MCP (ADR 0023). `POST /api/v1/mcp` speaks stateless streamable HTTP and authenticates with a personal API token (`Authorization: Bearer mbk_…`). This release has one tool, `whoami`; the rest of the catalog follows.

  `GET /api/v1/auth/me` called with an API token now also returns `token: { id, name, scopes, expiresAt }`.

### Patch Changes

- Updated dependencies [c03c2ed]
  - @mockbench/schema-core@0.1.0
