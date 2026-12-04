---
'@mockbench/api': minor
'@mockbench/api-contract': minor
---

Personal API tokens (ADR 0023). Create one with `POST /api/v1/tokens` and call the control plane with `Authorization: Bearer mbk_…`, for scripts and AI agents. Each token holds scopes:

- `read` is always on;
- `draft` is on by default;
- `deploy` is off by default.

Login, tokens, membership changes and destructive deletes stay session-only.

Also in this release:

- Versions and deployments record the token that made them (`viaToken`).
- The new `MOCKBENCH_HOSTNAME` setting gives agents a stable `.local` address.
