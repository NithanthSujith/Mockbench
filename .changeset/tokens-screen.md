---
'@mockbench/web': minor
---

A new **API tokens** screen, reached from the account menu (`/account/tokens`). You can create a token, see its secret once, and revoke tokens you no longer need. The screen also has a "Connect an AI agent" panel with a ready-to-paste `claude mcp add` command or JSON config. The panel puts the machine's stable name (`MOCKBENCH_HOSTNAME`) first, so saved configs keep working when the LAN IP changes.

Also in this release:

- Both setup scripts ask for that stable name. The default is `<hostname>.local`, and `--defaults` uses it.
- The copy buttons now copy on a plain-HTTP LAN address too, instead of only selecting the text.
