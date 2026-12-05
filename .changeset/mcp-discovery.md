---
'@mockbench/api': minor
---

AI agents can now explore Mockbench over MCP. Eight read-only tools: `list_workspaces`, `list_members`, `list_projects`, `get_project_overview` (a project, all its routes and cases, the latest deployment and its mock URL, in one call), `get_route`, `get_case`, `list_presets` and `export_project`.

The server also sends agents short instructions when they connect. Three reference documents are readable as MCP resources: `mockbench://docs/mock-schema`, `mockbench://docs/workflow` and `mockbench://docs/presets`. Every project is readable as `mockbench://projects/<slug>`.
