# MCP-03 — Authoring tools: projects, routes, cases, presets, schemas

Status: in review (main-session/MCP-03)
Phase: 6   Team: Agent
Depends on: MCP-01
Size: M

## Goal
An agent can build a whole draft: create a project, adjust its settings, add routes, and give each route cases with any status code. Schemas come from plain JSON examples. Catalog: AGENT-ACCESS §6.2–6.4.

## In scope
- **Tools:**
  - `create_project`, `update_project`, `import_project`, `create_workspace` (⚠);
  - `create_route`, `update_route`, `duplicate_route`, `delete_route` (⚠);
  - `create_case`, `update_case`, `set_default_case` (idempotent), `delete_case` (⚠);
  - `infer_schema`, `preview_schema`, `preview_case`;
  - `create_preset`, `update_preset`, `delete_preset` (⚠).
- **The `example` shortcut on `create_case` and `update_case`:**
  - `schema` and `example` are mutually exclusive (input error if both are given).
  - With `example`: call `schema.infer`, then `cases.create` or `cases.update` with the inferred schema. Return the case plus `inferenceWarnings`.
  - `example` with `statusCode: 204` is an input error that explains a 204 sends no body.
  - If inference returns `422`, no case is created or changed.
- **`preview_case`:** `cases.get` → `projects.get` (settings, components) → `presets.list` (enabled only) → `schema.preview` with `projectId`. Returns `{ statusCode, headers, body }`; `body` is the parsed JSON, or null for 204.
- **`preview_schema`:** same pipeline without the case; `project` is optional.
- **Tool descriptions** carry the domain facts an agent gets wrong:
  - `update_project`: settings and components affect the next publish only.
  - `create_route`: creates a default `OK` 200 case.
  - `delete_case`: the default case can't be deleted; make another case the default first.
  - `create_case`: case-selection headers `X-Mock-Case` and `X-Mock-Status`.
- **Destructive annotations** exactly as in AGENT-ACCESS §6.

## Out of scope
Publishing, deploying, `call_mock` (MCP-04); prompts (MCP-05); deleting projects or workspaces (excluded, AGENT-ACCESS §5.2).

## Contract
Tool names, inputs and annotations exactly as in AGENT-ACCESS §6.2–6.4. Inputs reuse registry body schemas. No new dependency.

## Acceptance criteria
- [x] `create_case { routeId, name: "Not found", statusCode: 404, example: { error: "not_found", message: "User 7 does not exist" } }` stores a schema whose `preview_case` body has the same keys and value types as the example.
- [x] `create_case` with both `schema` and `example` is rejected before any loopback call. `example` + 204 is rejected with the explanation.
- [x] An `example` over the MockSchema depth limit returns the `422 validation_failed` `depth_exceeded` envelope, and no case row exists.
- [x] `create_route` on a colliding path returns `409 route_conflict` with `details[0].routeId`.
- [x] `delete_case` on the default case returns `409 case_is_default`; `set_default_case` on another case and then `delete_case` succeeds.
- [x] `update_project { settings: { mode: "random" } }` changes the draft project and leaves the deployed snapshot unchanged (checked through REST).
- [x] With a `read`-only token, every tool in this unit except `infer_schema`, `preview_schema` and `preview_case` returns `403 insufficient_scope` with `details: [{ required: "draft" }]`.
- [x] `preview_case` applies an enabled preset and ignores a disabled one.
- [x] The annotations snapshot matches AGENT-ACCESS §6 (test reads tool metadata).

## Tests
SDK client against the in-process app; FND-09 factories; snapshot of tool metadata.

## Implementation notes
- `preview_case` also calls `routes.get`: a case carries its `routeId` but not its `projectId`, so the route is the only way to find the project. AGENT-ACCESS §5.1 now maps `routes.get` to `preview_case`, and `projects.get` / `projects.getBySlug` / `presets.list` to `preview_schema` and `preview_case` (amended in this PR).
- `preview_case` headers are what the data plane sends for the case: its own headers, plus `Content-Type: application/json; charset=utf-8` unless one of them names a type. A 204 has no `Content-Type` and `body: null`. The diagnostic `X-Mock-*` headers depend on the deployed version, so a preview leaves them out.
- The mutually-exclusive `schema` / `example` rule and the 204 rule are a `superRefine` on the tool input, so the SDK reports them as input errors before the tool runs. `update_case` applies the 204 rule only when `statusCode` is in the call; the tool does not fetch the case first.
- Read-only registry keys (`slug` and `workspaceId` on `update_project`, `isDefault` on `update_case`) are left out of the tool inputs, so the SDK rejects them before any loopback call.
- The delete tools return `{ deleted: true, <id> }` instead of an empty result.
- Non-destructive writes set `destructiveHint: false` explicitly (the MCP default is `true`). The annotations test checks every registered tool against the AGENT-ACCESS §6 tables: ⚠ means `destructiveHint`, a tool whose endpoints are all `read`-scoped has `readOnlyHint`, and an `idempotentHint: true` note means `idempotentHint`. An inline snapshot pins the 18 authoring tools.
- MCP-01's 403 test used a stand-in `create_workspace` tool. It now calls the real one.

## Open questions
None.
