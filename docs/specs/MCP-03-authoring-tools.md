# MCP-03 — Authoring tools: projects, routes, cases, presets, schemas

Status: draft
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
- [ ] `create_case { routeId, name: "Not found", statusCode: 404, example: { error: "not_found", message: "User 7 does not exist" } }` stores a schema whose `preview_case` body has the same keys and value types as the example.
- [ ] `create_case` with both `schema` and `example` is rejected before any loopback call. `example` + 204 is rejected with the explanation.
- [ ] An `example` over the MockSchema depth limit returns the `422 validation_failed` `depth_exceeded` envelope, and no case row exists.
- [ ] `create_route` on a colliding path returns `409 route_conflict` with `details[0].routeId`.
- [ ] `delete_case` on the default case returns `409 case_is_default`; `set_default_case` on another case and then `delete_case` succeeds.
- [ ] `update_project { settings: { mode: "random" } }` changes the draft project and leaves the deployed snapshot unchanged (checked through REST).
- [ ] With a `read`-only token, every tool in this unit except `infer_schema`, `preview_schema` and `preview_case` returns `403 insufficient_scope` with `details: [{ required: "draft" }]`.
- [ ] `preview_case` applies an enabled preset and ignores a disabled one.
- [ ] The annotations snapshot matches AGENT-ACCESS §6 (test reads tool metadata).

## Tests
SDK client against the in-process app; FND-09 factories; snapshot of tool metadata.

## Open questions
None.
