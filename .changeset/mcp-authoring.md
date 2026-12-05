---
'@mockbench/api': minor
---

AI agents can now build a draft over MCP: create and update projects, import one, create a workspace, and add, change, duplicate or delete routes, cases and presets. `create_case` and `update_case` take a plain JSON `example` and infer the schema from it. `infer_schema`, `preview_schema` and `preview_case` show what a schema or saved case will return, with the project's settings and enabled presets applied, before anything is published. Deletes and `create_workspace` are marked destructive, so the agent's client asks before running them.
