# 0025 — AUTH-06: clipboard fallback copies, stable-address note is inline text
Status: accepted      Date: 2026-12-05

## Context
AUTH-06's drift check found two mismatches between the spec and the code:
- The spec's clipboard fallback is "select the text, then `document.execCommand('copy')`". The existing `apps/web/src/lib/copy.ts` (FND-13), used by the Try-it panel and the topbar, only selects the text and asks the user to press Ctrl/Cmd+C.
- The spec's connect panel links to the README's "Stable address" section. That section does not exist yet (MCP-05 writes it), the web UI has no outbound links, and the repository has no canonical URL in `package.json`.

## Decision
1. **`copyText` tries `execCommand('copy')` after selecting.** It returns `'copied'` when that succeeds and `'selected'` (the user presses Ctrl/Cmd+C) when it does not. Every existing caller gets the better behaviour. `navigator.clipboard` stays the first choice in a secure context.
2. **The stable-address note is inline text, with no link.** The panel explains the `.local` name and a DHCP reservation in one or two lines. The UI keeps no outbound links, which fits the LAN-only model. MCP-05 may revisit this when the README section exists.

The owner chose both.

## Consequences
- AUTH-06's spec is amended to match.
- `execCommand` is deprecated, but every supported browser still implements it, and it is the only way to copy without a secure context.

## Revisit if
- Browsers remove `execCommand('copy')`: the fallback degrades to `'selected'` with no code change.
