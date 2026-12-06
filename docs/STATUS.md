# Mockbench — status and how to resume

Last updated: 2026-12-06 (**`v0.1.1` released**: OPS-01 (#89) and the version fix (#90); the README now points at it; before that, **`v0.1.0` released**, the first stable release, with Phase 6; Phase 6 merged: #80–#86; the owner drove Mockbench with Claude Code over MCP; before that, 2026-11-23 after #66: `v0.1.0-beta.1` is released and green, and the quickstart now runs `scripts/setup.sh`). This file is the hand-off: read it first in a new session, then `docs/PLAN.md` for the full plan.

## Where we are

**Phase 1 (freeze) is complete and tagged `contracts-v1`.** All 14 FND units are `done`. The HTTP contract, the 11-table schema, `schema-core`, the design system and the Docker/LAN stack are frozen; a change goes through the main session and updates `docs/API-CONTRACT.md`, `docs/DESIGN.md` and the registry together. One amendment since the freeze: the data-plane error `503 mock_unavailable` (ADR 0018, #40), seven mock-error codes, still 53 endpoints.

**Phase 2 (backend foundations) is done.** All units merged (PRs #1-#13, #19, #27, #31, #37, #38).

**Phase 3 (screens and the publish loop) is done in `main`.** Merged: AUTH-03 (#14), PRJ-04 (#15), BLD-04 (#20), WS-03 (#22), RUN-09 (#23), BLD-05 (#24), WS-04 (#29), BLD-07 (#30), RUN-05 data plane (#31), PRJ-05 settings (#32), BLD-11 live preview (#34), BLD-09 JSON tab and inference (#35), RUN-07 log writer (#37), RUN-08 logs API and screen (#38), XC-01 end-to-end suite (#39). Fixes: #16 #17 #18 #21 #25 #26 #33 #36 (two attempts at a flaky BLD-07 test; the second sets the name with one change event, never type char by char in tests) and #40.

**The first usable release loop works end to end and CI proves it:** register, create a project and route, build a schema (Builder or JSON tab, with inference), preview, publish, deploy, call the mock from outside the browser, read the request log. The Playwright `e2e` job runs it against the real `docker compose` stack at `mockbench.lan.test` in about 2 minutes.

**Merged on 2026-11-14 (owner named them):** #41-#44 (RUN-11 demo seed, BLD-05 case bar fix, log filters in the URL with `zod` in `apps/web`, BLD-12 Try-it panel), then #45 control-plane rate limit 600/min (ADR 0019), #46 RUN-13 data-plane rate cap (`MOCK_RATE_LIMIT`, wired in `app.ts`), #49 RUN-10 version diff, #47 PRJ-03 presets screen and #48 BLD-10 advanced attributes and components. #41, #44 and #46 merged with a failing `ownership` check, expected because they edit main-session files. Flaky tests that needed a re-run: `bin/migrate` timing (#43) and FND-09 lock-kill (#49). Imported presets are created disabled (follow-up PR to #47). Then #51 REL-01 README/docs/examples, #52 PRJ-06 export and import, #53 BLD-08 drag reorder and virtualized rows.

**Merged on 2026-11-18 (owner named them):**
- #54: spec status sync.
- #55: ADR 0020 release rulings, which drops RUN-12 and `CACHE_FANOUT` and adds the AUTH-04 spec.
- #56: REL-03 contribution scaffolding. It adds Changesets, the `pr-checks.yml` title and changeset checks, CodeQL and `contributing-smoke`. It also fixes `pnpm dev`, which had never started the API: `server.ts` now exports `run(env)`.
- #57: the REL-02 release workflow `docker.yml`. The web image now runs as non-root (`nginx-unprivileged`). The owner merged it in the web UI, because `gh` lacks the `workflow` scope.
- #58: AUTH-04 `dist/reset-password.js`. It went in on branch `main-session/AUTH-04`, because the spec puts most of its files with the main session.

**Merged on 2026-11-20 (owner named them):** #60 (ADR 0021 and the RUN-14 spec, docs only) and #61 (the RUN-14 implementation). #61 was built on #60's branch, so once #60 squash-merged, #61 conflicted on `docs/STATUS.md` and `docs/specs/RUN-14-baked-size-cap.md`: the same content had reached `main` as a different commit. It was resolved by merging `main` into the branch and keeping the branch side in every hunk, which left the tree byte-identical to the pre-merge commit. **Expect this whenever a docs PR is split out of an implementation branch; merge the docs PR first and resolve in favour of the implementation branch.**

**Phase 4 is 11 of 11 and every planned unit is in `main`.** What is left is not implementation: REL-03's owner check, and whether to cut a `v0.1.0` proper.

**Merged on 2026-11-23:** #66, which makes the from-source quickstart `git clone`, `bash scripts/setup.sh`, `docker compose up`. `SESSION_SECRET` is the only setting with no safe default, so `docker compose up` on a fresh clone used to fail; `setup.sh` (and `setup.ps1` for Windows outside Git Bash) asks for the port and the two secrets, generates a strong value when the answer is empty, and derives `.env` from `.env.example`. `--defaults` is the non-interactive form, `--force` overwrites. A fresh install no longer logs the placeholder warning at all.

**`.env.example` keeps its placeholder `SESSION_SECRET` deliberately.** `e2e/run.sh`, `scripts/lan-smoke.sh`, `scripts/readme-smoke.sh` and two CI jobs all boot with `--env-file .env.example`, so emptying that value breaks every one of them. Only its comments changed. Both setup scripts run from wherever `.env.example` is, so the same file works in a checkout and as a standalone asset downloaded beside `docker-compose.pull.yml`; the release workflow now attaches both. `readme-smoke.sh` gained a `setup` step that exercises the script in a temp directory, so it never touches the `.env` of whoever runs it.

**`v0.1.0-beta.1` is released and green** (all five jobs: publish api, publish web, inspect, smoke, release). It is a prerelease, both images are multi-arch, and `latest` still does not exist. Images carry the `v`: `ghcr.io/nithanthsujith/mockbench-api:v0.1.0-beta.1`. Verified by running the README's published-release block in an empty directory against the real assets: `setup.sh` generated a secret standalone, the stack came up healthy, both README curls matched byte for byte, and the api log carried no placeholder warning. https://github.com/NithanthSujith/Mockbench/releases/tag/v0.1.0-beta.1

**Open PR:** #67 adds `docs/images/editor.png` to the README, the repository's first tracked image. It touches no workflow, so it does not need a web-UI merge. More screenshots (request log, version diff, presets) were offered and deferred.

## Do these next, in order

0. **Phase 7, post-`v0.1.0`, aimed at `v0.1.1`.**
   - **OPS-01** (agent-friendly configuration) merged (#89, 447d597): `.env.example` is now the typed settings catalog (`# @type` per setting, `MOCKBENCH_VERSION` included); `setup.sh --list [--json] / --get / --set` and `setup.ps1 -List / -Get / -Set` validate and change single lines of `.env`; root `AGENTS.md` for operating Mockbench, linked from `CLAUDE.md` and the README; MCP resource `mockbench://docs/configuration` (generated by `pnpm config:docs`, checked in, freshness-tested) and `whoami.server.setupHints`. ADR 0026 records the three drift rulings. Left: the owner check (a fresh Claude Code session sets the hostname via `--set` without searching source).
   - **Version fix** merged (#90, bfbfe34): `changeset version` run twice, so the fixed group (`api`, `web`, `schema-core`, `api-contract`) is `0.1.1` and each package has a `CHANGELOG.md` with a `0.1.0` entry (the changesets that shipped in `v0.1.0`) and a `0.1.1` entry (OPS-01, marked patch to match the agreed `v0.1.1`, and this fix). `whoami`, the MCP server info and `system.instance` already read `apps/api/package.json`; tests now assert they report it and never `0.0.0`. The optional `docker.yml` tag-equals-version check is not included. **`v0.1.1` released 2026-12-06** (run 47662217274: publish api + web, inspect, smoke, release all green; `latest` and `v0.1` moved; the image reports `0.1.1`). The README's release block now points at `v0.1.1` and pins with `setup.sh --set MOCKBENCH_VERSION=v0.1.1`. From now on, each release runs `pnpm changeset version` before tagging.
1. **Phase 6, AI agent access (ADR 0023, accepted 2026-12-04).** Plan: `docs/AGENT-ACCESS.md`, PLAN.md §10.
   - Done: the docs (#79) and **AUTH-05** (#80): API tokens, bearer auth, `tokenScope` on every endpoint, `viaToken`, `MOCKBENCH_HOSTNAME`. The contract has 56 endpoints.
   - **MCP-01** merged (#81, 2026-12-05): the router at `/api/v1/mcp`, the loopback client, the tool frame, `whoami`, and the coverage test. `auth.me` returns the token's info when called with one (ADR 0024). The manual LAN `claude mcp add` check is still to do; AUTH-06's panel now gives the command to paste.
   - **AUTH-06** merged (#82, 2026-12-05): `/account/tokens` (create with a one-time reveal, list, revoke), the "Connect an AI agent" panel, `lib/mcp-url.ts`, and `MOCKBENCH_HOSTNAME` in both setup scripts. ADR 0025: copy tries `execCommand('copy')`, and the stable-address note is inline text.
   - **MCP-02** merged (#83, 2026-12-05): the 8 discovery tools, the server instructions, three docs resources and `mockbench://projects/{slug}`, plus the freshness tests. The loopback client now returns each validated response as sent (key order as in REST).
   - **MCP-03** merged (#84, 2026-12-05): the 18 authoring tools (projects, workspaces, routes, cases with the `example` shortcut, `infer_schema`, `preview_schema`, `preview_case`, presets) and the annotations test. AGENT-ACCESS §5.1 now maps `routes.get` to `preview_case`.
   - **MCP-04** merged (#85, 2026-12-05): the 9 release and testing tools (`publish_version`, `list_versions`, `get_version`, `diff_versions`, `deploy_version`, `list_deployments`, `flush_cache`, `call_mock`, `list_requests`). The coverage test now pins the exact 36-tool catalog. `publish_version` returns the summary without the snapshot (AGENT-ACCESS §6.5).
   - **MCP-05** merged (#86, 2026-12-06): `e2e/mcp-agent.spec.ts` runs the spec's 14-step agent loop with the SDK client through nginx (about 2.5 s in the loop run); the `scaffold_api` and `add_error_cases` prompts; README "Stable address" and "Use with an AI agent"; `docs/site/ai-agents.md`, whose exclusion table a test keeps equal to AGENT-ACCESS §5.2. The spec file sorts after `first-release.spec.ts` on purpose: the golden loop must register the first user.
   - The owner followed the README walkthrough with Claude Code against a local stack on 2026-12-06 and it worked (MCP-05 criterion 4).
   - Left: the LAN `claude mcp add` check from a second machine (MCP-01). Phase 6 shipped in `v0.1.0` (2026-12-06).
1. (Done 2026-11-20) **REL-02 is green.** `v0.1.0-rc.1` failed because the pushed image tag lost its `v` (`0.1.0-rc.1`), so every `inspect` check asked for a tag that did not exist; fixed in #63, which also made `inspect`/`smoke` log in to GHCR (worth keeping, but it fixed nothing — see the REL-02 spec's correction, the packages are public) and `v0.1.0-rc.2` (run 44798370535) passed all four jobs - publish, inspect, smoke and release. The prerelease carries `docker-compose.pull.yml` and the env sample, and the smoke job pulled the published images into an empty directory and passed the golden loop. REL-02's criteria are ticked and its status is `done`. One leftover, not blocking: GHCR holds a stray `0.1.0-rc.1` from the failed run, worth deleting in Package settings. The packages are **public** (they inherit the repository's visibility), so `docker compose pull` needs no login — verified by an anonymous manifest fetch and by running the README's Option A end to end on 2026-11-21.
2. REL-03: the owner checks that the issue forms render under *New issue*, then ticks the last criterion. **This is the only open unit.**
3. (Done 2026-11-20, #61) RUN-14, the total baked-size cap: 64 MiB, `422 baked_too_large`, ADR 0017 and ADR 0021. It added an error to `versions.publish` (still 53 endpoints).
4. (Done 2026-11-18) XC-01: both deferred checks are live; spec ticked, `Depends on` left as written.
5. (Done 2026-11-21) Playwright backlog cleared: `e2e/infer.spec.ts` (BLD-09), `e2e/logs.spec.ts` (RUN-08 polling) and `e2e/members.spec.ts` (WS-04) run against the real stack. The loop suite is 21 tests, about 31 s. Only the REL-01 README GIF is still outstanding from the old backlog.
6. The permission system blocks merges the owner has not named, merges of PRs with a failing check unless named, and `--admin` merges. Force-pushes need explicit approval per branch.

## Decisions pending (owner)

- **Rate limit:** resolved 2026-11-14: control-plane default raised from 100 to 600 requests a minute per session (ADR 0019). Sign-in stays 10 a minute per IP.
- ~~**REL-02 tag**~~: done. `v0.1.0-rc.2` (2026-11-20) and `v0.1.0-beta.1` (2026-11-23) both ran green. **`v0.1.0` released 2026-12-06** (run 47617952980: publish api + web, inspect, smoke, release all green). It is the first stable release: `v0.1.0`, `v0.1` and `latest` are the same image. The README's published-release block now points at it. From `v0.1.1` on, `pnpm changeset version` runs before each tag, so the packages carry the release version and each has a `CHANGELOG.md`.
- ~~**RUN-11 "three routes"**~~: confirmed by the owner on 2026-11-20 as `GET /users`, `GET /users/:id` (with the 404 `Not found` case) and `POST /users`, exactly as merged. No change needed.

## Decisions made

- **ADR 0020 (2026-11-18):**
  - Changesets cover anything shipped: api, web, schema-core and api-contract in one fixed group. Tests, docs and fixtures are exempt, and so is any PR with the `no-changeset` label.
  - The commit-lint check runs on the PR title only.
  - RUN-12 is dropped, because v1 is single-instance.
  - The CLI password reset became AUTH-04.

- **PRJ-03, BLD-10 and RUN-13 conventions (2026-11-14, accepted by merge):** imported presets are created disabled; preset rule values are read as JSON if they parse, otherwise as a plain string (no ADR yet); "Save as component" is copy-only and a component rename the server refuses keeps the old name too; RUN-13 logs a rate-limited request in `request_logs` only when the project is already warm in the cache.
- **ADR 0017 (2026-11-11):** last-owner race loser may get 409, 403 or 404; Argon2 stays m=19456 KiB, t=2, p=1 and the login limiter stays keyed on IP; a default `v<seq>` label that collides is a 409 `label_taken`; total baked size cap is 64 MiB (not built). Create-workspace dialog lives in `features/workspaces`. Data plane lowercases the slug before the cache lookup.
- **ADR 0018 (2026-11-12):** a version that cannot be loaded answers `503 mock_unavailable` (`project_not_published` now means only "no active version"); `OPTIONS` never needs the project to exist and reads `settings.cors` only from a warm cache; read-only builder keeps the collapse twists usable ("no edit control"); the seeded-mode preview sentence stays "Values are drawn from stable pools seeded by the key and position."; retention numbers are not exposed on `system.instance`.
- **PRJ-01 unknown keys in `settings`:** rejected by the server (`ProjectSettingsInput` is a `strictObject`). Ruled.

## Open decisions and notes

- **schema-core:** `mockNodeZod` has no OpenAPI id; clean fix is one line inside schema-core (main session only). `validateSchema` returns no node count on failure, so the preview says "more than 50,000 values" instead of a real N (needs a schema-core change).
- **Known limitation:** `inferSchema` cannot preserve the order of integer-like keys (`"200"`).
- **Node floor:** `apps/web/test-node-shim.mjs` exists only because this machine has Node 22.12 (jsdom needs 22.15+).
- **Golden-loop wording (XC-01):** UUIDs are v5 over the project id, so a new project's preview cannot equal the committed golden; the suite masks UUIDs. The preview is pretty-printed and the data plane serves compact JSON; the suite compares `JSON.stringify(JSON.parse(preview))`.
- **e2e:** `e2e/` is not covered by the root typecheck (the Playwright `.mjs` entry has no types), so a wrong property name in a spec only shows up when the suite runs — three of the four first-draft failures in the 2026-11-21 additions were exactly that. Fixtures for the newer specs go over the API through `e2e/support/owner.ts`, which caches the OWNER session **on disk** under `test-results/`: Playwright starts a fresh worker after a failing test, and an in-memory cache alone meant every later file signed in again, spending the 10/minute per-IP limiter and turning one real failure into three. Playwright's request client ignores Chromium's `--host-resolver-rules`, so `e2e/support/lan.ts` shims Node's `dns.lookup`. `pnpm e2e` uses `E2E_PORT` (default 8080; use 18080 when something else holds 8080).
- **RUN-09:** the LIVE pill shows `LIVE <label>`. BLD-04 only counts routes in the rail. BLD-05 asks confirmation before deleting a case.
- **UI kit:** there is no `danger` button variant; PRJ-05 uses `ghost` with `border-bad text-bad`. Adding one touches `components/ui/` (main session).
- **WS-04:** the spec's "settings stub link" was left out (no workspace settings route). The 360 px members table is untested in a browser.
- **Timing-sensitive tests** fail under machine load and pass alone: FND-09 lock-kill, `bin/migrate` unreachable-URL timing, schema-core `purity.test.ts` ESLint spawns, `build.test.ts` timing, and when running the whole web suite in parallel several 5 s timeouts. CI is fine. Keep real-time waits in new tests under about 1 s and use `--maxWorkers=2` locally if the web suite times out.
- **Seeded edge case (RUN-03):** an active version with no `deployments` row creates one and fires the hook when re-deployed.
- **RUN-07:** `request_logs.matched_route_id/matched_case_id` are null for every mock error, including `case_not_found`. The writer is the authoritative redactor; the router's own list lacks `x-auth-token`.

## How to resume (environment gotchas)

- **Docker Desktop stops across sessions.** Start `C:\Program Files\Docker\Docker\Docker Desktop.exe`, then `docker start mockbench-test-pg` (postgres:16-alpine, user/password `mock`, host port 55432, `TEST_DATABASE_URL` defaults to `postgres://mock:mock@127.0.0.1:55432/postgres`). Without it about 150 API tests fail with a clear message.
- **GitHub CLI:** `gh` is at `C:\Program Files\GitHub CLI`, logged in as `NithanthSujith`. Its token has no `workflow` scope, so it cannot merge a PR that changes `.github/workflows/`. The owner merges those in the web UI or runs `gh auth refresh -s workflow`. The shared 5,000/hour quota was exhausted once; poll sparingly (`gh pr checks N --watch` is fine).
- **Remote:** `https://github.com/NithanthSujith/Mockbench.git`, branch `main`, tag `contracts-v1`. Squash merges, delete branch.
- **Stale CI merge ref:** a re-run of CI reuses the old merge ref. To pick up changes on `main`, merge `main` into the PR branch and push normally (no force needed), or rebase and force-push with the owner's approval.
- **Worktrees:** agents work in `.claude/worktrees/` (git-ignored). Fresh worktrees need `pnpm install --frozen-lockfile`. A usage-limit reset can delete an agent's worktree before it writes anything; the agent re-attaches one to its branch.
- **Usage limits:** the 5-hour limit hit again with 3 agents plus heavy test runs. Launch at most about 3-5 agents; resume cut-off agents by messaging them.
- **Shell quirks:** heredocs with apostrophes break the shell tool (use the file tool). `sleep` followed by another command is blocked; use `gh ... --watch` or run in the background.
- **Run the app:** `cp .env.example .env && docker compose up`, then http://localhost:8080 (or the LAN IP). UI only with fake data: `pnpm --filter @mockbench/web dev:mock`. Component gallery at `/_dev/ui` in dev.
- **PR checks (since #56):** the PR title must be a conventional commit. A change to a shipped package needs a `.changeset/*.md` (run `pnpm changeset`) or the `no-changeset` label.
- **Checks before any commit:** `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `pnpm build`, `pnpm contract:docs --check`. Run prettier from the repo root only.
- **No attribution lines** in commits or PRs (`.claude/settings.json`).

## Progress snapshot

| Phase | Units | Done |
| --- | --- | --- |
| 1 Freeze | 14 | 14 |
| 2 Slice foundations | 14 | 14 |
| 3 Screens and publish loop | 14 | 14 (all merged, including BLD-12 #44) |
| 4 Depth | 11 (RUN-12 dropped, ADR 0020; RUN-14 added, ADR 0021) | 11 |
| 5 Release | 4 (AUTH-04 added) | 4. REL-02 proven by `v0.1.0-rc.2` and `v0.1.0-beta.1`; REL-03 has one owner check left |
| 6 AI agent access | 7 (AUTH-05, AUTH-06, MCP-01–05) | 7, shipped in `v0.1.0`; the LAN `claude mcp add` check is left |
| 7 Post-`v0.1.0` | 2 so far (OPS-01, version fix) | 0. Both merged; `v0.1.1` released |
