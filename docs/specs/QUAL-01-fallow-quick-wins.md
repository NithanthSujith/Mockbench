# QUAL-01 — Static-analysis quick wins: unused deps, one cursor module, distinct export names

Status: done
Phase: maintenance   Team: main session
Depends on: —
Size: S

## Goal
Fix the three mechanical findings from a `npx fallow` run (v3.52.0, 2026-12-02) that carry real cost, without changing any behaviour:
- three dependencies are installed but never imported;
- the keyset-cursor code is copied into four list queries;
- some feature helpers share export names with unrelated helpers, which makes grepping misleading.

## In scope
- Remove `@codemirror/lang-json`, `@dnd-kit/sortable` and `@dnd-kit/utilities` from `apps/web/package.json`. Only `@dnd-kit/core` and the codemirror `state`/`view`/`lint` packages are imported.
- Add `apps/api/src/http/cursor.ts` with:
  - `cursorTs(column)`, the microsecond `to_char` select;
  - `encodeCursor` / `decodeCursor`, which throws `400 invalid_cursor`;
  - `keysetAfter(createdAt, id, after, 'asc' | 'desc')`;
  - `pageOf(rows, limit)`.
- Make `projects/queries.ts`, `requests/service.ts`, `versions/service.ts` and `versions/deploy.ts` use it instead of their own copies.
- Rename helpers so each export name means one thing:
  - `features/versions/LivePill` → `ActiveVersionPill`. It is the topbar slot; `LivePill` stays the badge in `components/ui`.
  - In `features/presets/rules.ts`: `nameProblem` → `presetNameProblem`, `exportFileName` → `presetFileName`, `exportText` → `presetFileText`. The project-file and settings-form helpers keep their names.

## Out of scope
- The cursor format, its validation rules, and the `invalid_cursor` error. All are unchanged.
- Function complexity, duplicated dialog markup and unused type exports. Those are QUAL-02 onwards.
- `handlers` / `areas` in every module index. fallow flags these as duplicate exports, but they are the module convention.

## Contract
- No API, schema or contract change. Removes three web runtime dependencies; adds none.

## Acceptance criteria
- [x] `pnpm typecheck`, `pnpm lint` and the web build pass.
- [x] The existing pagination tests for projects, requests, versions and deployments pass against Postgres 16 unchanged, including every `invalid_cursor` case.
- [x] `http/cursor.test.ts` covers: a round trip; rejection of non-JSON, null, array, missing field, millisecond timestamps and non-UUID ids; the first page having no keyset; and `pageOf` issuing a cursor only when the fetch overflowed.
- [x] No module under `apps/api/src/modules` defines its own cursor regexes or `decodeCursor`.
- [x] fallow reports no unused dependencies and no duplicate export for `LivePill`, `nameProblem`, `exportText` or `exportFileName`.
