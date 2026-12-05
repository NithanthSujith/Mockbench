---
'@mockbench/api': minor
---

AI agents can now release and test over MCP: publish a version, list and compare versions, deploy or roll back (only with a token that has the `deploy` scope, and the client asks first), flush the mock cache, call the deployed mock with `call_mock`, and read the request log. `call_mock` only reaches `/mock/<slug>/` on this server and never forwards `Host`, `Authorization` or `Cookie`.
