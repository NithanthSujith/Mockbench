# QUAL-02 — Web duplication: one form-dialog footer, one file read/download helper

Status: done
Phase: maintenance   Team: main session
Depends on: —
Size: S

## Goal
Remove the two largest copied blocks in `apps/web` that fallow (v3.52.0, 2026-12-02) reports as clone groups, without changing behaviour or markup.

## In scope
- `FormDialogFooter` in `components/ui/dialog.tsx`, exported from the ui barrel. It renders:
  - the form-level failure as `role="alert"`;
  - then `DialogFooter` with a Cancel `DialogClose` and the submit button.
- The New Project, New Route, New Workspace and Import Project dialogs use it instead of their four copies.
- `lib/json-file.ts`, with `readFileText(file)` (FileReader) and `downloadJson(name, text)` (a data URL on a temporary `<a download>`). Both work outside a secure context.
- `PresetsScreen`, `ImportProjectDialog` and `ExportProjectButton` use it instead of their own copies.

## Out of scope
- The two delete dialogs. Their submit buttons differ: danger styling, and a click handler instead of a submit button.
- The table header-group markup shared by `LogsScreen` and `VersionsScreen`. It is 15 lines, and a shared version would need TanStack Table generics for little gain.
- The remaining small (5–10 line) clone groups.

## Contract
- No API or contract change; no new dependency. The DOM rendered by each dialog is unchanged.

## Acceptance criteria
- [x] Typecheck and lint pass; web tests 508/508 pass unchanged, including the dialog, import/export and presets download tests.
- [x] No feature file defines its own `FileReader` reader or data-URL download.
- [x] fallow no longer reports the dialog-footer or file-helper clone groups.
