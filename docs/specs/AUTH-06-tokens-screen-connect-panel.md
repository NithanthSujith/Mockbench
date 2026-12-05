# AUTH-06 — Tokens screen and "Connect an AI agent" panel

Status: in review (main-session/AUTH-06)
Phase: 6   Team: Core (route tree, `lib/`, setup scripts) + Auth (`features/auth/`)
Depends on: AUTH-05, AUTH-03
Size: M

## Goal
A signed-in user can create, see and revoke API tokens, and copy a working MCP connection command. The command prefers a stable `.local` hostname over the current IP, so a teammate's config survives DHCP changes (ADR 0023 §11, AGENT-ACCESS §10).

## In scope
- **Route (main session).**
  - `/account/tokens` in the route tree; it imports the screen from `apps/web/src/features/auth/screens/TokensScreen.tsx` (the route-tree test requires `features/<area>/screens/`); its parts live in `features/auth/tokens/`.
  - An "API tokens" item in the account menu.
  - DESIGN route map amended.
- **Typed client (main session, `apps/web/src/lib/api`).** `tokens.list`, `tokens.create`, `tokens.revoke` from the registry. `lib/mcp-url.ts` builds the candidate URLs:
  - `http://<hostname>:<window.location.port>/api/v1/mcp` when `instance.hostname` is set;
  - `${window.location.origin}/api/v1/mcp` always.

  Port 80 is omitted. Nothing is hardcoded.
- **Tokens screen.**
  - A table (TanStack Table) with columns: name, prefix (mono), scopes as chips, created, last used ("never" when null), expires, and a revoke action with a confirmation dialog.
  - Revoked and expired tokens are shown dimmed, below the active ones.
- **Create dialog** (TanStack Form):
  - name;
  - scopes, where `read` is ticked and disabled, `draft` is ticked, and `deploy` is unticked with the helper text "Lets the agent change what everyone on the network receives";
  - expiry: 30, 90 (default), 365 days, or never.

  On success, a one-time reveal: the secret in a mono field with a copy button, the warning "You won't see this again", and the connect panel pre-filled with the secret.
- **"Connect an AI agent" panel** (on the screen, and in the reveal step):
  - Tabs: **Claude Code** (`claude mcp add --transport http mockbench <url> --header "Authorization: Bearer <token>"`) and **JSON** (an `mcpServers` entry with `type: "http"`, `url`, `headers`).
  - URL choice: the hostname URL first, labelled "Stable name"; the current address second, labelled "This address (may change)".
  - Outside the reveal step, the token shows as the placeholder `mbk_…`.
  - A short inline note explains the stable address (the `.local` name, or a DHCP reservation for a permanent box). No outbound link (ADR 0025).
- **Clipboard.** Copy uses `navigator.clipboard` when available. Otherwise it falls back to selecting the text plus `document.execCommand('copy')`, because a LAN IP over HTTP is not a secure context. The shared `lib/copy.ts` gains this, so every caller benefits; when `execCommand` fails the text stays selected for Ctrl/Cmd+C (ADR 0025).
- **Setup scripts (main session).** `scripts/setup.sh` and `setup.ps1` ask "Name teammates use to reach this machine" with the default `<hostname>.local` (lowercased, from `hostname`). `--defaults` uses the detected value. `--force` overwrites. The answer is written to `.env` as `MOCKBENCH_HOSTNAME`. The `readme-smoke` setup step asserts the line.

## Out of scope
- Editing a token's scopes.
- Admin views of other users' tokens.
- Showing `viaToken` on the versions screen.
- mDNS advertising.

## Contract
Consumes AUTH-05's `tokens.*` and `instance.hostname`. New route `/account/tokens`. No new dependency.

## Acceptance criteria
- [x] Creating a token shows the secret exactly once. Closing the dialog and reopening the screen shows only its prefix.
- [x] `read` cannot be unticked. `deploy` is unticked by default. The created token's scopes match the ticks.
- [x] Revoking asks for confirmation, then the row moves to the revoked group with no page reload (query invalidation).
- [x] With `MOCKBENCH_HOSTNAME=legion-pc.local` and the app opened at `http://192.168.1.20:8090`, the panel shows `http://legion-pc.local:8090/api/v1/mcp` first and `http://192.168.1.20:8090/api/v1/mcp` second. With the variable unset, it shows only the second.
- [x] No string `localhost` or `127.0.0.1` in the new code (existing lint or grep check).
- [x] Copy works on plain HTTP served from a LAN IP (Playwright, non-secure context).
- [x] Both setup scripts write `MOCKBENCH_HOSTNAME` in interactive mode and with `--defaults`.
- [x] Tokens only, dark theme only, Plex Mono for the secret, prefix, URL and command.

## Tests
- Component tests for the screen, dialog and panel (MSW from registry examples).
- `mcp-url.ts` unit tests (port 80, explicit port, hostname unset).
- A Playwright step in the e2e suite: create a token, copy the command.
- `readme-smoke` setup step.

## Implementation notes
- Copy fallback and the stable-address note follow ADR 0025.
- The connect panel uses the page's scheme for the stable-name URL (`http:` on a LAN), and shows a single URL when the page is already open at the stable name.
- Setup scripts: the default is the first label of `hostname` (Windows: `COMPUTERNAME`) plus `.local`; typing `none` leaves `MOCKBENCH_HOSTNAME` commented out.
- The Playwright step is `e2e/tokens.spec.ts` in the CI `e2e` suite (real stack at `http://mockbench.lan.test`, a non-secure context). It also uses the secret as a bearer token, then revokes it and expects `401`.
- The interactive `setup.sh` run is asserted in `readme-smoke` through util-linux `script`; `setup.ps1` was checked by hand in both modes (no Windows CI job).

## Open questions
- Should the panel also appear as an "Connect an agent" button in the project shell's topbar? Deferred until someone asks.
