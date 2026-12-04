# AUTH-05 — API tokens, bearer auth and scopes

Status: draft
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
  - New global error `403 insufficient_scope`, details `{ required: 'read' | 'draft' | 'deploy' | 'session' }`.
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
- [ ] `tokens.create` returns the secret once. `tokens.list` never returns it or the hash. The database stores only the HMAC.
- [ ] A bearer request to every `read` endpoint succeeds with a `read`-only token. Every `draft` endpoint gets `403 insufficient_scope` `{ required: 'draft' }`. `deploy.create` gets `{ required: 'deploy' }`. A table-driven test iterates the whole registry.
- [ ] Every `tokenScope: none` endpoint returns `403 insufficient_scope` `{ required: 'session' }` to any token, including one with all three scopes.
- [ ] A token held by a **viewer** with `draft` scope gets `403 forbidden` on `routes.create` (the role still applies).
- [ ] A token can't create, list or revoke tokens.
- [ ] Revoked, expired or unknown tokens get `401 unauthenticated` with `WWW-Authenticate: Bearer`. No cookie is cleared or set on bearer requests.
- [ ] A bearer `POST` without `X-Mockbench-Client` succeeds. A cookie `POST` without it still gets `403 csrf_rejected`. A request with both a bearer token and a cookie is authenticated by the token only.
- [ ] A user's 21st active token gets `409 token_limit`. A revoked or expired token frees a slot.
- [ ] `reset-password` revokes all of the user's tokens. Another user's tokens survive.
- [ ] Rate limit: 601 requests in a minute on one token returns `429`. A second token of the same user is unaffected.
- [ ] Publishing and deploying with a token record `viaToken`; with a session, `viaToken: null`. Deleting the token sets the reference to null without the `versions` trigger rejecting it.
- [ ] `system.instance.hostname` reflects `MOCKBENCH_HOSTNAME`, or is null. An invalid value fails config at startup with a clear message.
- [ ] `pnpm contract:docs` is clean. The OpenAPI document includes `tokens.*` and the bearer security scheme.

## Tests
- DB tests (FND-09) for issue, resolve, revoke and expiry.
- The registry-wide scope matrix test.
- CSRF and cookie precedence tests.
- Rate-limit keying.
- Trigger clean-up.
- Config parsing for `MOCKBENCH_HOSTNAME`.

## Open questions
- Should a token's scopes be editable after creation? Assumed no: revoke and create a new one. That keeps the audit simple.
