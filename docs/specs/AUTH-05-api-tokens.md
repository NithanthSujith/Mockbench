# AUTH-05 — API tokens, bearer auth and scopes

Status: done
Phase: 6   Team: Core (main session: db, contract, http, access) + Auth (module)
Depends on: AUTH-01, AUTH-02, AUTH-04, RUN-03
Size: L

## Goal
A user can create a personal API token and call the control plane with `Authorization: Bearer mbk_…`. The token is limited by scopes declared per endpoint in the registry and never exceeds the user's workspace role. This is the credential every agent (MCP-01) uses. Rulings: ADR 0023. Exposure matrix: `docs/AGENT-ACCESS.md` §4–§5.

## In scope
- **Database (main session).** A migration that adds:
  - table `api_tokens(id uuid v7 pk, user_id fk→users on delete cascade, name text 1–60, prefix text, token_hash text unique, scopes text[] not null, expires_at timestamptz null, last_used_at timestamptz null, revoked_at timestamptz null, created_at)`, with an index on `(user_id) where revoked_at is null`;
  - `versions.created_by_token_id` and `deployments.deployed_by_token_id`, both uuid, nullable, fk→`api_tokens` on delete set null.

  The `versions` immutability trigger is amended to allow the set-null clean-up of the new column (as it already does for `created_by`).
- **Registry (main session).**
  - New required field `tokenScope: 'read' | 'draft' | 'deploy' | 'none'` on every endpoint, with values exactly as in AGENT-ACCESS §5.1–5.2. `registry.ts` validation rejects an endpoint without it.
  - New endpoints:
    - `tokens.list`: `GET /tokens`, session, `tokenScope: none`. Returns the caller's tokens newest first. The list never includes the hash or the secret.
    - `tokens.create`: `POST /tokens`, session, `none`. Request `{ name, scopes, expiresInDays: 30 | 90 | 365 | null }`. Response `201 { token: ApiToken, secret: string }`. Errors `409 token_limit`, `422` if `scopes` lacks `read` or has unknown or duplicate values.
    - `tokens.revoke`: `DELETE /tokens/:tokenId`, session, `none`. Returns `204`, idempotent. `404` for another user's token.
  - New type `ApiToken = { id, name, prefix, scopes, expiresAt, lastUsedAt, revokedAt, createdAt }`.
  - New global error `403 insufficient_scope`, `details: [{ required: 'read' | 'draft' | 'deploy' | 'session' }]`.
  - `VersionSummary` and `Deployment` gain `viaToken: { id, name } | null`.
  - `system.instance` gains `hostname: string | null`.
- **Config (main session).** `MOCKBENCH_HOSTNAME`: optional; hostname characters only (no scheme, port or path), at most 253 characters. `.env.example` gets a commented line.
- **HTTP pipeline (main session, `apps/api/src/http/`).**
  - Bearer resolution runs before the session middleware. A request that carries `Authorization` never reads the cookie.
  - CSRF: a request authenticated by bearer skips the `X-Mockbench-Client` check. A request with **neither** credential keeps the current check.
  - Rate limit: keyed by token id for bearer requests.
- **Access (main session, `apps/api/src/access/`).** One function `scopeAllows(scopes, tokenScope)`, applied centrally from the registry wiring after authentication and before the role check. Session requests are unaffected.
- **Auth module.**
  - `apps/api/src/modules/auth/tokens.ts`: issue (32 random bytes, `mbk_` + base64url, HMAC with `SESSION_SECRET`), resolve (hash lookup; reject revoked or expired; set `req.auth`), touch `last_used_at` (at most once per 60 s per token), revoke.
  - The `tokens.*` handlers.
  - `req.auth` becomes `{ userId, sessionId: string | null, tokenId: string | null, scopes: Scope[] | null }`.
  - `reset-password` (AUTH-04) and user deactivation revoke all of the user's tokens in the same transaction.
- **Attribution.** `versions.publish` and `deploy.create` store `req.auth.tokenId`. Their list and get responses fill in `viaToken`.
- **Docs, in the same commit.**
  - API-CONTRACT: §1.6 gains `Authorization`; the CSRF paragraph, error table and rate-limit text are amended; new §3.12 Tokens; `viaToken`; `hostname`. Run `pnpm contract:docs`.
  - DESIGN: data model gains `api_tokens`; env table gains `MOCKBENCH_HOSTNAME`; threat model gains a tokens paragraph.

## Out of scope
- The tokens screen (AUTH-06).
- The MCP endpoint (MCP-01).
- Workspace-restricted tokens and OAuth (ADR 0023, *Revisit if*).
- Showing `viaToken` in the versions UI (a follow-up for RUN-09).

## Contract
- **Endpoints:** `tokens.list`, `tokens.create`, `tokens.revoke` (count goes from 53 to 56).
- **Error:** `403 insufficient_scope`.
- **Registry field:** `tokenScope`.
- **Types:** `ApiToken`, `viaToken`, `instance.hostname`.
- **Request context:** `req.auth` shape above. `tokenId` and `scopes` are null for cookie sessions.
- **Environment:** `MOCKBENCH_HOSTNAME`.
- **No new runtime dependency.**

## Acceptance criteria
- [x] `tokens.create` returns the secret once. `tokens.list` never returns it or the hash. The database stores only the HMAC.
- [x] A bearer request to every `read` endpoint succeeds with a `read`-only token. Every `draft` endpoint gets `403 insufficient_scope` with `details: [{ required: 'draft' }]`. `deploy.create` gets `[{ required: 'deploy' }]`. A table-driven test iterates the whole registry.
- [x] Every `tokenScope: none` endpoint returns `403 insufficient_scope` with `required: 'session'` to any token, including one with all three scopes.
- [x] A token held by a **viewer** with `draft` scope gets `403 forbidden` on `routes.create` (the role still applies).
- [x] A token can't create, list or revoke tokens.
- [x] Revoked, expired or unknown tokens get `401 unauthenticated` with `WWW-Authenticate: Bearer`. No cookie is cleared or set on bearer requests.
- [x] A bearer `POST` without `X-Mockbench-Client` succeeds. A cookie `POST` without it still gets `403 csrf_rejected`. A request with both a bearer token and a cookie is authenticated by the token only.
- [x] A user's 21st active token gets `409 token_limit`. A revoked or expired token frees a slot.
- [x] `reset-password` revokes all of the user's tokens. Another user's tokens survive.
- [x] Rate limit: 601 requests in a minute on one token returns `429`. A second token of the same user is unaffected.
- [x] Publishing and deploying with a token record `viaToken`; with a session, `viaToken: null`. Deleting the token sets the reference to null without the `versions` trigger rejecting it.
- [x] `system.instance.hostname` reflects `MOCKBENCH_HOSTNAME`, or is null. An invalid value fails config at startup with a clear message.
- [x] `pnpm contract:docs` is clean. The OpenAPI document includes `tokens.*` and the bearer security scheme.

## Tests
- DB tests (FND-09) for issue, resolve, revoke and expiry.
- The registry-wide scope matrix test.
- CSRF and cookie precedence tests.
- Rate-limit keying.
- Trigger clean-up.
- Config parsing for `MOCKBENCH_HOSTNAME`.

## Implementation notes
- **`details` is an array.** The error envelope's `details` is always an array (API-CONTRACT §1.3), so the scope error is `details: [{ required }]`, not the bare object the draft named. ADR 0023, AGENT-ACCESS and the MCP specs were aligned.
- **Pipeline:** `request-id → bearer → csrf → cookies → session → rate-limit → [require-session? → token-scope → json-body → …]` (`apps/api/src/http/control-plane.ts`).
  - The bearer step answers `401` for any `Authorization` header that is not a live `Bearer mbk_…` token, including `Basic` and empty headers.
  - For token requests the cookie step yields `{}`, so the session middleware never sees the cookie and never sets or clears one.
- **Scope check:** `scopeAllows()` lives in `access/permissions.ts`, next to the role matrix. It runs for every endpoint, public ones included, so a token on `auth.login` gets `403` with `required: 'session'`.
- **Token service:** `modules/auth/tokens.ts`, which also holds the `tokens.*` handlers. The auth module now owns the areas `auth` and `tokens`.
  - The 20-token limit is checked under `SELECT … FOR UPDATE` on the user row.
  - Scopes are stored and returned in canonical order (`read, draft, deploy`).
- **Deactivation:** there is no deactivation endpoint yet, so it is enforced at resolve time. The token lookup joins `users.is_active = true`, so a deactivated user's tokens stop working at once, without rows changing.
- **Migration:** `0003_api_tokens.sql` was generated by drizzle-kit, plus a hand-appended `CREATE OR REPLACE` of `versions_reject_update()`. The function allows only the set-null clean-up of `created_by` and/or `created_by_token_id`.
- **Attribution:** `publishVersion` and `deployVersion` take an `Actor` (`{ userId, tokenId }`) or a bare user id, so existing callers and tests are unchanged.
- **Contract docs:** every §3 table gained a **Token** column. `scripts/contract-docs-lib.mjs` compares it with `tokenScope` (`token_mismatch`). The registry rejects an endpoint without `tokenScope`, and rejects `deploy` on a `GET`.
- **Test harness:** `t.token(userId?, { scopes, expiresInDays, name })` issues a real token, and `t.bearer(secret)` is a client that sends only `Authorization`. MCP-01 builds on both.
- **Compose:** `docker-compose.yml` and `docker-compose.pull.yml` pass `MOCKBENCH_HOSTNAME` through. It is documented in `docs/site/environment-variables.md` and `.env.example` (commented out).
- **Tests:**
  - `modules/auth/tokens.test.ts` (18 cases, including the registry-wide scope matrix);
  - `api-contract` scope-matrix and registry-validation tests;
  - `versions-logs.test.ts` trigger cases;
  - config cases;
  - a `contract-docs` token-column case.

## Open questions
- Should a token's scopes be editable after creation? Assumed no: revoke and create a new one. That keeps the audit simple.
