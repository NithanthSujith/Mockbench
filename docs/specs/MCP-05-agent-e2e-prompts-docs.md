# MCP-05 — End-to-end agent scenario, prompts and docs

Status: done (#86)
Phase: 6   Team: Core
Depends on: MCP-02, MCP-03, MCP-04, AUTH-06
Size: M

## Goal
CI proves that an MCP client can run the whole loop against the real `docker compose` stack. Users get two ready-made prompts and a README section that takes them from "I have Mockbench" to "Claude Code is building my mocks" in under five minutes.

## In scope
- **Scripted end-to-end scenario,** `e2e/mcp-agent.spec.ts` (renamed from `agent.spec.ts`: the suite runs files alphabetically and the golden loop in `first-release.spec.ts` must register the first user, so this file sorts after it). It uses the MCP SDK client, not a model, so it is deterministic. Run in the existing `e2e` job against `mockbench.lan.test`:
  1. Register, then create a token with `read` and `draft` through REST.
  2. Connect through nginx at `/api/v1/mcp`.
  3. `whoami`.
  4. `create_project`.
  5. `create_route GET /users/:id`.
  6. `create_case` 404 and 500 from examples.
  7. `preview_case`.
  8. `publish_version`.
  9. `deploy_version` → expect `403 insufficient_scope`.
  10. Create a second token with `deploy`, then `deploy_version`.
  11. `call_mock` the default case, then with `status: 404` and with `case: "Server error"`.
  12. `list_requests` shows three entries.
  13. Publish a change, deploy, roll back, and `call_mock` shows the old body.
  14. Revoke the token → the next call gets `401`.
- **Prompts** (AGENT-ACCESS §7.3), in `apps/api/src/mcp/prompts.ts`:
  - `scaffold_api(description, project?)`;
  - `add_error_cases(routeId)`.

  Both tell the agent to preview before publishing and to ask before deploying.
- **Docs:**
  - README section "Use with an AI agent": create a token, the panel, `claude mcp add`, an example session transcript, and the scope table.
  - README section "Stable address": `.local` name, DHCP reservation, the panel fallback.
  - `docs/site/ai-agents.md`: a short version of AGENT-ACCESS §5 and §6 for users.
  - Threat-model note repeated: tokens do not make the server safe to expose.
- **Status:** PLAN.md and STATUS.md updated; the owner checks the README walkthrough against a running stack.

## Out of scope
Running a real model in CI. A stdio package. Prompts beyond the two named.

## Contract
Prompt names and arguments as in AGENT-ACCESS §7.3. No new dependency (the SDK client comes from MCP-01's package).

## Acceptance criteria
- [x] The scenario passes in the CI `e2e` job in under 60 s added time. (About 2.5 s locally in the full loop run; CI confirms on the PR.)
- [x] Step 9 asserts the active version is unchanged after the `403`.
- [x] Both prompts are listed by `prompts/list`, and their text mentions `preview_case` and asking before `deploy_version`.
- [x] (Owner) A fresh reader can follow the README section against a running stack and get a passing `call_mock` (owner ran it with Claude Code against a local stack, 2026-12-06).
- [x] `docs/site/ai-agents.md` lists exactly the AGENT-ACCESS §5.2 exclusions (test compares the two).

## Tests
The Playwright/Vitest e2e scenario above; prompts listing test; docs consistency test.

## Open questions
- Should a short screen recording of Claude Code driving Mockbench go into the README, like `docs/images/editor.png`? Owner's call after the loop works.
