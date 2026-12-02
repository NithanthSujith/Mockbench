# QUAL-05 — fallow config with the two-plane boundary; drop exports nothing imports

Status: done
Phase: maintenance   Team: main session (root config is main-session-only)
Depends on: —
Size: S

## Goal
Make `npx fallow` useful to run on this repo:
- quiet where its findings are noise;
- explicit about the exceptions we accept;
- enforcing CLAUDE.md's "two planes, one process" import rule as an architecture boundary.

Also remove the `export` keyword from symbols nothing outside their file uses.

## In scope
- **`.fallowrc.jsonc`:**
  - `unused-types` off. Exported prop, deps and result types are a module's surface.
  - `ignoreExports` for:
    - the module `handlers`/`areas` convention;
    - `MIGRATION_LOCK_ID` and `defaultMigrationsFolder`, which FND-09 names;
    - the data-plane barrel names RUN-05/06/07 define;
    - MSW `__mocks__/handlers`.
  - **Boundaries.** Zones: data-plane, control-plane (including `http/control-plane.ts`), api-shared (`db`, `http`, `access`), schema-core, api-contract.
    - The data plane and the control plane may not import each other.
    - schema-core may import nothing from the apps or the other package.
    - api-shared may not import either plane.
    - `app.ts` and `server.ts` wire both planes and are left unzoned.
  - `health.thresholdOverrides`, each with a reason:
    - `tokenizeJson` and `findJsonErrorOffset`, kept whole on purpose in QUAL-04;
    - `describe()` blocks in test files.
- **Remove `export`** from 33 symbols used only in their own file: API constants and helpers, test helpers and fixtures, and the contract-docs/docs-check library internals.
- **Delete `AUTH_WORDS`** from `scripts/contract-docs-lib.mjs`; nothing reads it.
- **`schema-core/test/helpers.ts`:** `Combo` becomes a plain union. Its source array existed only to derive the type.

## Out of scope
- Running fallow in CI. That needs a `.github/` change, which the owner must merge in the web UI; it is proposed separately.
- The remaining health findings. QUAL-03 and QUAL-04 took the worst; the rest are mostly React screens at cyclomatic 20–23.

## Contract
- None. No exported API of a package changes; the symbols that lost `export` had no importer.

## Acceptance criteria
- [x] Typecheck and lint pass. Tests pass: schema-core 564, api-contract 106, api 775 (+1 skipped), scripts 78. `pnpm contract:docs --check` passes.
- [x] With this config, fallow reports no boundary violations on `main`'s code.
- [x] The boundary rule fires. Temporary imports of data-plane → control-plane, control-plane → data-plane and schema-core → `apps/api/src/db` were each reported as a violation, then reverted.
- [x] Once QUAL-01 (#72) is merged, fallow reports no unused exports, dependencies or duplicate exports beyond what this config marks as intended.
