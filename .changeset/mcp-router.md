---
'@mockbench/api': minor
'@mockbench/api-contract': minor
---

AI agents can connect over MCP (ADR 0023). `POST /api/v1/mcp` speaks stateless streamable HTTP and authenticates with a personal API token (`Authorization: Bearer mbk_…`). This release has one tool, `whoami`; the rest of the catalog follows.

`GET /api/v1/auth/me` called with an API token now also returns `token: { id, name, scopes, expiresAt }`.
