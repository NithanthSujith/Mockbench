# QUAL-04 — Split BuilderRow and SchemaBuilder

Status: done
Phase: maintenance   Team: main session
Depends on: —
Size: M

## Goal
`SchemaBuilder` (376 lines) and `BuilderRow` (277 lines, cyclomatic 34, cognitive 56) are the two most complex UI functions fallow (v3.52.0, 2026-12-02) reports. Split them so each piece does one thing, with **identical DOM and behaviour**.

## In scope
- **`BuilderRow.tsx`**: `RowHandles` (drag + expand, the 24px targets), `KeyCell`, `RowActions`, `DropIndicator`, and a named `onKeyDown`.
- **New `builder-hooks.ts`**, holding the builder's non-rendering behaviour:
  - `useDebouncedEmit`, which emits the schema, holds it while min > max, and flushes on unmount;
  - `useFocusRequest`, which focuses a row's key input and scrolls a virtualised row into view first;
  - `useRowMoves`, for drag/drop and Alt+Arrow moves, the drop indicator and the announcement.
- **`SchemaBuilder.tsx`**: `RootBar`, `VirtualRows`, `DiscardChildrenDialog` and `componentNameFor`.

## Out of scope
- `tokenizeJson` (`components/ui/json-view.tsx`) and `findJsonErrorOffset` (`json-text.ts`). Both are flagged, but they are single-loop scanners whose branches follow the JSON grammar. Splitting them would spread one piece of state across closures without making them clearer, so they stay as they are.
- The screens fallow flags (Presets, Versions, Logs, Settings, Project list, Register).
- Any visual or behavioural change.

## Contract
- None; no new dependency.

## Acceptance criteria
- [x] Typecheck, lint and build pass; web tests 508/508, including the BLD-07/08/10 builder, drag, keyboard-move and virtualisation tests.
- [x] A temporary side-by-side test (not committed) rendered the original and refactored `SchemaBuilder` in six scenarios: worked example, read-only, with components, empty, issue badges + extra attributes, and 300 rows virtualised. Before and after opening an attribute panel and collapsing a row, the `innerHTML` was identical in every scenario, apart from dnd-kit's per-instance id counters.
- [x] fallow: `BuilderRow` cyclomatic 34 → 14 (277 → 153 lines); `SchemaBuilder` 376 → 202 lines, cognitive 50 → 34.
