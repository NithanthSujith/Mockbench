# @mockbench/web

## 0.1.1

### Patch Changes

- @mockbench/api-contract@0.1.1
  - @mockbench/schema-core@0.1.1

## 0.1.0

### Minor Changes

- 4ca4af2: A new **API tokens** screen, reached from the account menu (`/account/tokens`). You can create a token, see its secret once, and revoke tokens you no longer need. The screen also has a "Connect an AI agent" panel with a ready-to-paste `claude mcp add` command or JSON config. The panel puts the machine's stable name (`MOCKBENCH_HOSTNAME`) first, so saved configs keep working when the LAN IP changes.

  Also in this release:

  - Both setup scripts ask for that stable name. The default is `<hostname>.local`, and `--defaults` uses it.
  - The copy buttons now copy on a plain-HTTP LAN address too, instead of only selecting the text.

### Patch Changes

- d499c56: A design pass over every screen, with the rulings in ADR 0022:

  - The schema builder's columns line up at every depth.
  - Tables no longer widen the page on phones, and tall dialogs scroll.
  - Selects match input height.
  - Field borders and highlighted menu rows reach WCAG contrast.
  - Slow loads show a spinner, and failed loads show an error instead of an empty state.
  - One underlined link style.
  - The top bar stays on one line at 1000 px.
  - Register flags every empty field at once.

- Updated dependencies [5a09bff]
- Updated dependencies [c03c2ed]
- Updated dependencies [aa60f6e]
  - @mockbench/api-contract@0.1.0
  - @mockbench/schema-core@0.1.0
