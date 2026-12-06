# 0026 — OPS-01: MOCKBENCH_VERSION in the catalog, a checked-in configuration resource, the same four setup questions
Status: accepted      Date: 2026-12-06

## Context
OPS-01's drift check found three places where the spec and the code did not meet:
- `docker-compose.pull.yml` reads `MOCKBENCH_VERSION` (the image tag), and the README tells release users to `echo` it into `.env`. The spec's catalog and type table left it out, so `setup.sh --set MOCKBENCH_VERSION=…` would be refused and `--list` would call it a typo.
- The spec generates `mockbench://docs/configuration` "at build time from `.env.example`", but the api image's build context has no `.env.example` (`api.Dockerfile` copies only `apps/api` and `packages`), and the api tests read resources from the source tree.
- §2 says the interactive run reads descriptions and types from the parser "so a variable added there is offered", while the golden test requires the same `.env` for the same answers to the four existing questions.

## Decision
1. **`MOCKBENCH_VERSION` joins the catalog** as `# MOCKBENCH_VERSION=` (unset by default) with a new type `version`: `latest` or a tag `vX.Y`, `vX.Y.Z` or `vX.Y.Z-pre`; empty means latest. `--set` suggests the `v` when it is missing. Like `PORT` and `POSTGRES_PASSWORD` it is read by compose, not by the api.
2. **`configuration.md` is generated and checked in.** `pnpm config:docs` (`scripts/config-docs.mjs`, using the shared parser `scripts/env-catalog-lib.mjs`) writes `apps/api/src/mcp/resources/configuration.md`; `build.mjs` copies it like the other resources. A test fails when the file differs from a regeneration, so it cannot drift. No Dockerfile change. The file is excluded from Prettier, as generated output.
3. **The interactive run keeps its four questions** (port, two secrets, hostname). Their prompts and validation now come from the catalog; every other setting is copied with its default and shown by `--list`. "Offered" in §2 means listed and settable, not asked.

The owner chose all three. Two smaller rulings, recorded here:
- **`secret` also refuses `$`, backticks and backslashes**, besides spaces and quotes: Compose interpolates `$` in `.env`, so such a value would silently change. Typed secrets in the interactive run keep their stricter character set.
- **The `@type` ↔ `loadConfig` agreement test covers the settings the api reads.** `PORT`, `MOCKBENCH_VERSION` and `POSTGRES_PASSWORD` reach the stack only through compose (the host port mapping, the image tag, and `DATABASE_URL`), so for them the bad value is checked against `setup --set` alone.

## Consequences
- The spec's type table, contract and tests are amended to match.
- `README`'s release block keeps `echo MOCKBENCH_VERSION=… >> .env` until it points at a release whose `setup.sh` has `--set` (v0.1.1); the release PR switches it.
- A change to `.env.example` needs `pnpm config:docs` in the same commit; CI says so if it is forgotten.

## Revisit if
- The api image ever needs `.env.example` for another reason: generating at build time would then cost nothing.
