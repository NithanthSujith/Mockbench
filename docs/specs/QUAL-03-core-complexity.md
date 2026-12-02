# QUAL-03 — Split the most complex functions in schema-core and the data plane

Status: done
Phase: maintenance   Team: main session (schema-core is main-session-only)
Depends on: —
Size: M

## Goal
Split up the five most complex non-UI functions that fallow (v3.52.0, 2026-12-02) flags, with **no change to any output**: issues, generated bodies, warnings, matches and errors stay byte-identical.

| Function | Cyclomatic before | After |
| --- | --- | --- |
| `schema-core/validate.ts` `checkNode` | 39 | below threshold (largest piece: `nodeType`) |
| `dataplane/compiled-version.ts` constructor | 27 | below threshold |
| `dataplane/compiled-version.ts` `match` | 22 | 17 (`splitPath`) |
| `schema-core/generate.ts` `leaf` | 27 | 17 |
| `schema-core/infer.ts` `inferMany` | 23 | 11 |

## In scope
- **`checkNode`** becomes:
  - `nodeType`, the shape, limit and type checks;
  - `checkCommonAttrs`;
  - one checker per type (`checkRange`, `checkEnum`, `checkObject` + `checkFieldKey`, `checkArray`, `checkRef`), dispatched from a `TYPE_CHECKS` table.

  Issues are emitted in the same order with the same paths.
- **`leaf`**: the deterministic per-type rule (step 5 of the FND-03 rules) moves to a pure `deterministicValue(node, k, n, projectId, ptr)`.
- **`inferMany`**: the object branch moves to `inferObject` and the array branch to `inferArray`. Key collection becomes a pure `collectKeys`. Warning order is unchanged.
- **`CompiledVersion`**:
  - the constructor uses `parseBaked`, `compileRoute`, `insert` and `storeBodies`;
  - `match` uses `splitPath` and `toParams`.

  The checks run in the same order, with the same `CompileError` messages.

## Out of scope
- The UI components fallow flags (`BuilderRow`, `SchemaBuilder`, the screens), `tokenizeJson` and `findJsonErrorOffset`. They will get a separate spec.
- Any change to the generation rules, the issue codes or the matching semantics.

## Contract
- None. schema-core's public exports are unchanged; no new dependency.

## Acceptance criteria
- [x] schema-core: typecheck, lint, and all 564 tests pass, including the FND-03 goldens in both environments, the property tests, and the browser-platform bundle/purity tests.
- [x] Data plane: all 100 tests pass, including the 500-route compile and 100,000-match performance budgets.
- [x] A side-by-side run of the old and new `compileVersion` gives:
  - identical `match` results over 240 method/path pairs (HEAD, lowercase methods, `//`, trailing slash, bad escapes, `%2F`, fragments, `__proto__` params);
  - the same throughput: about 215–220 ms per 200k matches for both, and compile time within noise.
- [x] fallow reports none of the five functions above its previous complexity.
