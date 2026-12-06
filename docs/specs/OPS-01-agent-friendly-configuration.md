# OPS-01 — Agent-friendly configuration

Status: in review (one criterion awaits an owner check)
Phase: 7 (post-`v0.1.0`)   Team: Core
Depends on: AUTH-06 (`MOCKBENCH_HOSTNAME`, both setup scripts), MCP-02 (docs resources, `whoami`), REL-02 (release assets)
Size: M

## Goal

An AI coding agent asked to change a Mockbench setting ("set the hostname to `legion-pc.local`", "turn off sign-up") finds the setting, its meaning and the command to change it **without reading source code**, and changes it with one validated command. A person gets the same benefit.

Today the owner asked Claude Code to set `MOCKBENCH_HOSTNAME` and it searched the codebase to learn what the variable does and what a valid value looks like. Four gaps caused that:

1. **`.env.example` is half documented.** `ALLOW_SIGNUP`, `SEED_DEMO`, `LOG_LEVEL`, `LOG_RETENTION_DAYS`, `LOG_RETENTION_ROWS` and `POSTGRES_PASSWORD` have no comment. Its "full reference" line points at `docs/specs/FND-10-api-skeleton.md`, an internal build spec, not at the user doc `docs/site/environment-variables.md`. `SESSION_TTL_DAYS` and `MOCK_CACHE_MAX_MB` are passed through by `docker-compose.yml` but missing from `.env.example` altogether.
2. **There is no way to change one setting.** `setup.sh` / `setup.ps1` write a whole `.env` from scratch (and refuse to overwrite one without `--force`, which regenerates the secrets). An install whose `.env` predates a variable — the owner's predates `MOCKBENCH_HOSTNAME` (AUTH-06) — has no supported way to add it. The agent hand-edits the file and guesses the value format.
3. **Nothing tells an agent how to *operate* Mockbench.** `CLAUDE.md` is for agents *developing* Mockbench (ownership, specs, workflow). An agent asked to configure a running install reads it, learns nothing useful, and falls back to searching the code.
4. **`whoami` reports `hostname: null` without saying how to fix it.**

## In scope

### 1. `.env.example` is the single, machine-readable settings catalog

- Every variable the compose stack passes to a container appears in `.env.example`: uncommented with its default when it has one, commented out (`# KEY=`) when it is unset by default. Adds `SESSION_TTL_DAYS=30` and `MOCK_CACHE_MAX_MB=256`, and (ADR 0026) `# MOCKBENCH_VERSION=`, which `docker-compose.pull.yml` reads as the image tag: every `${NAME}` either compose file interpolates is in the catalog.
- Every variable is preceded by **one to three comment lines**, its description, written for a reader who has not seen the code: what it changes, when to change it, and what changing it does to a running install where that matters (`SESSION_SECRET`: signs everyone out; `POSTGRES_PASSWORD`: applied only when the database volume is first created).
- Directly above the description, one **type line**: `# @type <type>`, one of:

  | Type | Accepts | Used by |
  | --- | --- | --- |
  | `port` | integer 1–65535 | `PORT` |
  | `int` | integer ≥ 1 | `SESSION_TTL_DAYS`, `LOG_RETENTION_DAYS`, `LOG_RETENTION_ROWS`, `MOCK_CACHE_MAX_MB` |
  | `int?` | integer ≥ 1, or empty for "unset" | `MOCK_RATE_LIMIT` |
  | `bool` | `true` or `false` (written lower-case; `1`/`0` and any case accepted and normalised) | `COOKIE_SECURE`, `ALLOW_SIGNUP`, `SEED_DEMO` |
  | `enum a\|b\|…` | one of the listed words | `LOG_LEVEL` (`fatal\|error\|warn\|info\|debug\|trace\|silent`) |
  | `hostname` | a bare DNS name (the `HOSTNAME` regex in `config.ts`), or empty for "unset" | `MOCKBENCH_HOSTNAME` |
  | `version` | `latest` or a release tag `vX.Y`, `vX.Y.Z`, `vX.Y.Z-pre`, or empty for latest (ADR 0026) | `MOCKBENCH_VERSION` |
  | `secret` | any non-empty string without spaces, quotes, `$`, backticks or backslashes (Compose interpolates `$`; ADR 0026); never printed | `SESSION_SECRET`, `POSTGRES_PASSWORD` |

  Rules match what `apps/api/src/config.ts` accepts. A test (below) keeps the two in step. `PORT`, `MOCKBENCH_VERSION` and `POSTGRES_PASSWORD` are read by compose only, so for them the scripts' check is the only one.
- The header's reference line points at `docs/site/environment-variables.md` and names the commands of §2.
- `config.ts`'s header comment stops naming FND-10 as the variable table and names `.env.example` and `docs/site/environment-variables.md` instead. Behaviour is unchanged.

### 2. Setup scripts: `--list`, `--set`, `--get`

Added to `scripts/setup.sh` and, with PowerShell names, `scripts/setup.ps1`. All three work in a checkout and in a release download (next to `default.env.example` saved as `.env.example`), exactly where the scripts already run. Neither writes anything except `.env`.

- **`--list`** (`-List`): every variable in `.env.example`, in file order, with its type, its current value in `.env` (secrets shown as `set` / `not set`, never the value), its default, and the first line of its description. A variable missing from `.env` shows `(not in .env: default applies)`. A key in `.env` that `.env.example` does not know is listed at the end as `unknown — ignored by Mockbench (typo?)`. Output is plain aligned text; `--list --json` (`-List -Json`) prints a JSON array of `{ key, type, value, default, description, inEnv }` for agents (`value` is `null` for secrets).
- **`--get KEY`** (`-Get KEY`): the value in `.env`, or the default if absent; exits `1` for an unknown key. Refuses secrets (exit `2`, "secrets are never printed").
- **`--set KEY=VALUE`** (`-Set KEY=VALUE`), repeatable in one call:
  - Requires an existing `.env`; without one it says to run `setup.sh` first (exit `1`). Never creates `.env`, never touches a key it was not given, keeps comments, blank lines and line order. A key present (or commented out as `# KEY=`) is replaced in place; a key absent is appended at the end.
  - Validates against the `@type` before writing anything. On a bad value it writes nothing, exits `2`, and says what is accepted, with the nearest fix when there is an obvious one: `MOCKBENCH_HOSTNAME=http://legion-pc.local:8090` → "use the bare name: legion-pc.local". All keys of one call are validated before any is written.
  - Rejects a key not in `.env.example`, exit `2`. For the keys the compose file does not pass through (`CONTROL_RATE_LIMIT`, `LOGIN_RATE_LIMIT`, `TRUST_PROXY`, `NODE_ENV`) the message says so and points at `docs/site/environment-variables.md`, instead of writing a line that silently does nothing.
  - `KEY=` (empty) is accepted only for `int?`, `hostname` and other unset-able keys, and means "unset".
  - Warns, but still writes, for `SESSION_SECRET` ("signs everyone out") and `POSTGRES_PASSWORD` ("applies only to a new database volume; the existing database keeps its old password, so the api will fail to connect").
  - Ends with what to run next: `docker compose up -d` (or `docker compose -f docker-compose.pull.yml up -d` when that file is beside `.env` and `docker-compose.yml` is not). It does not run it.
- **Existing behaviour unchanged:** no-argument interactive setup, `--defaults`, `--force`, `--help`. `--help` lists the new options. `--set`/`--get`/`--list` cannot be combined with `--defaults` or `--force` (exit `2`).
- The interactive and `--defaults` paths read descriptions and types from the same `.env.example` parser, so a variable added there is offered, described and validated without a script change. "Offered" means listed by `--list` and settable with `--set`: the interactive run keeps its four questions (port, two secrets, hostname), whose prompts and validation now come from the catalog (ADR 0026).

### 3. `AGENTS.md` at the repository root: operating Mockbench

A short (≤ 150 lines) guide for an agent or person **running** Mockbench, not developing it. Sections:

1. **Start / stop / update** — the commands for a checkout and for a published release, with `PORT` and the `8080`-in-use case.
2. **Change a setting** — `setup.sh --list`, `--get`, `--set`, then the restart command. States that `.env.example` is the catalog and `docs/site/environment-variables.md` the reference, and that hand-editing `.env` is possible but `--set` validates.
3. **Common tasks**, each as the exact command(s): set the stable hostname; share on the LAN (find the IP, Windows firewall rule, `<computer-name>.local`); close sign-up after the team registers; add a teammate (UI path, roles); connect an AI agent (token, `claude mcp add`); rotate the session secret; see logs (`docker compose logs api`).
4. **What an agent must not do** — expose Mockbench to the internet, publish the Postgres port, set `COOKIE_SECURE=true` on plain HTTP, delete the `pgdata` volume, or print secrets.
5. **Developing Mockbench instead?** → `CLAUDE.md`.

`CLAUDE.md` gains one line at the top: "Operating or configuring a running Mockbench (not changing its code)? Read `AGENTS.md` instead." The README's "Other settings" section names `--list` / `--set` and links `AGENTS.md`.

### 4. MCP: point at the fix, expose the reference (read-only)

- **New docs resource `mockbench://docs/configuration`** (AGENT-ACCESS §7.2): `apps/api/src/mcp/resources/configuration.md`. Generated from `.env.example` (types, defaults, descriptions) plus a fixed preamble on `--list` / `--set` and the restart by `pnpm config:docs`, and checked in; a test fails when it differs from a regeneration, so it cannot drift (ADR 0026: the api image's build context has no `.env.example`). It contains **documentation only, never this server's values**.
- **`whoami`** gains `server.setupHints: string[]`, empty when there is nothing to say. When `MOCKBENCH_HOSTNAME` is unset it contains: "MOCKBENCH_HOSTNAME is not set, so mockBaseUrl uses the address you connected with and saved agent configs break if this machine's IP changes. On the Mockbench host run `bash scripts/setup.sh --set MOCKBENCH_HOSTNAME=<name>.local` (Windows: `scripts\setup.ps1 -Set MOCKBENCH_HOSTNAME=<name>.local`), then `docker compose up -d`. See mockbench://docs/configuration." The field is a list so later hints need no shape change; this unit adds only this one.
- The server instructions (`instructions.md`, ≤ 350 words, tested) gain one sentence: settings are changed on the host with `setup.sh --set`; no tool changes them; read `mockbench://docs/configuration`.
- **No tool reads or writes server settings.** AGENT-ACCESS §5.2/§9 ("no way to read server settings") still holds: the resource is the same text as `.env.example`, which ships with every release. `system.instance` already returns `hostname`; nothing new crosses the API.

### 5. Docs

- `docs/site/environment-variables.md`: adds a "Change a setting" section (the three commands, the restart) at the top; its tables stay the human reference. Every variable it lists is in `.env.example` or in "Settings for unusual setups".
- `docs/AGENT-ACCESS.md` §7.2 (new resource row, its freshness test), §6.1 (`whoami` gains `setupHints`), §7.1 (the instructions sentence).
- `docs/site/ai-agents.md`: one paragraph under "Connect an agent" — the agent can tell you how to set the hostname but cannot change it.

## Out of scope

- Any API endpoint or MCP tool that reads or changes server configuration (would need an ADR: settings live in the host's `.env`, outside the app's trust boundary).
- Reloading settings without a restart.
- Making `CONTROL_RATE_LIMIT`, `LOGIN_RATE_LIMIT` or `TRUST_PROXY` settable through compose.
- Attaching `AGENTS.md` to the GitHub release (touches `.github/workflows/`; release users get the documented `.env.example` and `setup.sh --list` instead). See Open questions.
- The `0.0.0` server version (package versions never bumped). Separate fix.
- Secret rotation as a command (`--rotate`). `AGENTS.md` documents doing it with `--set`.

## Contract

- **Scripts:** `setup.sh --list [--json] | --get KEY | --set KEY=VALUE…`; `setup.ps1 -List [-Json] | -Get KEY | -Set KEY=VALUE…`. Exit codes: `0` done, `1` missing `.env` / unknown key on `--get`, `2` invalid usage or value (nothing written).
- **`.env.example` format:** per variable, `# @type <type>` then 1–3 `# ` description lines then `KEY=default` or `# KEY=`. Parsed by both scripts and by `scripts/env-catalog-lib.mjs` (docs check, config test, `pnpm config:docs`); documented in a comment at the top of the file.
- **Root script:** `pnpm config:docs` regenerates `configuration.md`. No new dependency.
- **MCP:** resource `mockbench://docs/configuration` (`text/markdown`); `whoami.server.setupHints: string[]` (additive; existing fields unchanged).
- No REST endpoint changes; `packages/api-contract` untouched. No new runtime dependency.

## Acceptance criteria

- [x] `.env.example` lists every variable `docker-compose.yml` passes to the api or web containers, each with an `@type` line and a description; the reference line points at `docs/site/environment-variables.md`.
- [x] For every variable, the `.env.example` default is accepted by `loadConfig`, and for each `@type` one representative bad value is rejected by both `loadConfig` and `setup.sh --set` (test). For the compose-only settings (`PORT`, `MOCKBENCH_VERSION`, `POSTGRES_PASSWORD`) the bad value is checked against `setup.sh --set` alone (ADR 0026).
- [x] `setup.sh --set MOCKBENCH_HOSTNAME=legion-pc.local` on a `.env` without that key appends it and changes no other byte; on a `.env` with it (set or commented out) replaces it in place.
- [x] `setup.sh --set MOCKBENCH_HOSTNAME=http://legion-pc.local:8090` exits `2`, writes nothing, and suggests `legion-pc.local`.
- [x] `setup.sh --set A=good B=bad` writes neither.
- [x] `setup.sh --set CONTROL_RATE_LIMIT=100` exits `2` and explains compose does not pass it through.
- [x] `setup.sh --list --json` parses as JSON, contains every `.env.example` key, and never contains the value of `SESSION_SECRET` or `POSTGRES_PASSWORD`.
- [x] `setup.sh --get SESSION_SECRET` exits `2` without printing it.
- [x] `setup.ps1` passes the same cases (run with `pwsh` in CI on Linux), and both scripts print the same `--list --json` for the same `.env`.
- [x] `--defaults`, `--force` and the interactive run produce the same `.env` as before for the same answers (golden test), apart from the two added variables. The interactive golden case drives `setup.sh` only: `Read-Host -AsSecureString` cannot read piped input.
- [x] `mockbench://docs/configuration` lists every `.env.example` key with its type and default, and contains no value from the running server's environment (test boots with a distinctive `SESSION_SECRET` and hostname and asserts neither appears).
- [x] `whoami` returns `setupHints` with the hostname hint when `MOCKBENCH_HOSTNAME` is unset and `[]` when it is set.
- [x] `instructions.md` stays ≤ 350 words.
- [x] `AGENTS.md` exists, ≤ 150 lines, every command in it is checked by docs-check (scripts and flags it names exist; links resolve); `CLAUDE.md` and the README link it.
- [ ] (Owner) A fresh Claude Code session in the repository, asked "set the Mockbench hostname to `<computer-name>.local`", does it via `setup.sh --set` without searching source files.

## Tests

- `scripts/setup.test.ts` (new, Vitest): runs `bash scripts/setup.sh` against fixture `.env` files in a temp directory (copying `setup.sh` and `.env.example`, as a release download does), covering every criterion above; the PowerShell cases run the same table through `pwsh` (Windows PowerShell 5.1 on a Windows machine without `pwsh`, which is what most Windows users run) and skip with a message when neither is installed. CI's `check` job installs nothing new: `pwsh` ships on GitHub's Ubuntu runners. The interactive case sets `MOCKBENCH_SETUP_INTERACTIVE=1`, a test-only switch that keeps `setup.sh` from falling back to `--defaults` when stdin is not a terminal.
- `scripts/docs-check.test.ts`: extends the existing `envExampleVars` / `documentedVars` checks — every `.env.example` variable has an `@type` and a description; every compose-passed variable is in `.env.example`; `AGENTS.md` links and commands resolve.
- `apps/api/src/__tests__/config.test.ts`: the `@type` ↔ `loadConfig` agreement test (reads `.env.example`).
- `apps/api/src/mcp/__tests__/`: resource freshness and no-values test; `whoami.setupHints` with and without a hostname; instructions word count (existing).

## Open questions

Both closed with their defaults by the owner (2026-12-06):

- Attach `AGENTS.md` to the GitHub release next to `setup.sh`? **No**; revisit if release-only users ask. It would touch `.github/workflows/docker.yml` (an owner web-UI merge).
- Should `--set` offer to run the restart itself (`--restart`)? **No**: it prints the command; an agent can run it, and a person sees what will happen.
