---
'@mockbench/api': minor
---

OPS-01: agent-friendly configuration. `.env.example` is now a typed settings catalog, and
`scripts/setup.sh --list / --get / --set` (`setup.ps1 -List / -Get / -Set`) show and change single
settings with validation. New MCP resource `mockbench://docs/configuration`; `whoami` returns
`server.setupHints`, which says how to set `MOCKBENCH_HOSTNAME` when it is unset. New root
`AGENTS.md` for operating Mockbench.
