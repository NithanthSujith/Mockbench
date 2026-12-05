# MCP-04 — Release and testing tools

Status: draft
Phase: 6   Team: Agent
Depends on: MCP-01
Size: M

## Goal
An agent can publish a version, compare it with the deployed one, deploy or roll back (only with the `deploy` scope and the user's consent), and then call the live mock and read the request log to check the result. Catalog: AGENT-ACCESS §6.5–6.6.

## In scope
- **Tools:** `publish_version`, `list_versions`, `get_version` (`includeSnapshot` defaults to false), `diff_versions`, `deploy_version` (⚠, `deploy` scope), `list_deployments`, `flush_cache` (idempotent), `call_mock`, `list_requests`.
- **`publish_version`:** `422 publish_invalid` and `422 baked_too_large` details are returned verbatim. The tool description tells the agent to fix the named cases and retry.
- **`deploy_version`:**
  - The description requires the agent to get the user's explicit go-ahead, naming the version label and summarising `diff_versions` against the active version.
  - The same tool performs rollback.
  - Deploying the already-active version returns the existing deployment (the REST no-op).
- **`call_mock`:**
  - Validates `path`: must start with `/`, no `..` segment, no `://`, at most 2,048 characters.
  - Builds `/mock/<slug><path>` plus the query, and calls it over loopback via `client.callMock`.
  - `case` becomes `X-Mock-Case`; `status` becomes `X-Mock-Status`. User `headers` may not set `Host`, `Authorization` or `Cookie`; those are dropped, and their names are listed in `droppedHeaders`.
  - Returns `{ status, headers, body, durationMs, mockError }`. `body` is the parsed JSON when the content type is JSON, otherwise text. It is truncated at 64 KB. `mockError` is true when `X-Mock-Error: true`.
  - The description states that this hits the **deployed** version only, and to use `preview_case` for drafts.
- **`get_version`** without `includeSnapshot` drops `snapshot` from the response.
- **Coverage:** once this merges, enable the exact tool-list assertion in MCP-01's coverage test.

## Out of scope
`versions.delete` (excluded); request-log retention changes; prompts and end-to-end tests (MCP-05).

## Contract
Tool names, inputs and annotations exactly as in AGENT-ACCESS §6.5–6.6. No new dependency.

## Acceptance criteria
- [ ] Publish → `diff_versions` → `deploy_version` → `call_mock` returns the new case body. `deploy_version` to the previous version, then `call_mock`, returns the old body (rollback takes effect on the next request).
- [ ] A token without `deploy` gets `403 insufficient_scope` with `details: [{ required: "deploy" }]` from `deploy_version`, and the active version is unchanged.
- [ ] `publish_version` on a project with an invalid case returns `publish_invalid` with `details[].caseId`, and no version is created.
- [ ] `call_mock` with `case: "Not found"` returns that case's status. With `status: 500` it returns the first 500 case. With an unknown case name it returns `400 case_not_found` and `mockError: true`.
- [ ] `call_mock` with path `/../api/v1/tokens`, `http://evil/x`, or a `Host` header override never leaves `/mock/<slug>/`. A test asserts the loopback URL that was built.
- [ ] `call_mock` on a project with no deployment returns the data plane's own `404` or `mockError` envelope, not a tool crash.
- [ ] Each `call_mock` appears in `list_requests`.
- [ ] `get_version` with no flag has no `snapshot` key. With the flag, a snapshot over 100 KB comes back as `truncated: true`.
- [ ] Deploying through a token records `viaToken` on the deployment (AUTH-05).
- [ ] MCP-01's exact tool-list assertion is enabled and passes with 36 tools.

## Tests
SDK client against the in-process app including the data plane. Path-safety table test.

## Open questions
- `call_mock` shares the `MOCK_RATE_LIMIT` bucket for `127.0.0.1` with all agents on the server (ADR 0023, *Consequences*). Acceptable for v1; revisit if a team reports `429`s from agents.
