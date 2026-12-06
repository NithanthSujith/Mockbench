# Use Mockbench with an AI agent

An AI coding agent such as Claude Code can build, publish and test your mocks for you. Mockbench speaks the [Model Context Protocol](https://modelcontextprotocol.io) (MCP) at `/api/v1/mcp` on the same address as the web UI. The agent signs in with a personal API token, and can do only what that token's scopes and your role allow.

Mockbench itself never calls a model and makes no outbound connection. The agent runs on your machine and connects in, as a browser would.

**Tokens protect the control plane. They do not make Mockbench safe to expose to the internet.** The mock URLs (`/mock/...`) still take no authentication, by design. Keep the instance on a trusted private network.

## Connect an agent

1. In the web UI, open **Account → API tokens** and choose **New token**. Give it a name ("Claude Code"), keep the default scopes (`read` and `draft`) and an expiry.
2. The secret (`mbk_…`) is shown **once**. The **Connect an AI agent** panel next to it shows a ready-made command with the secret filled in. Copy it:

   ```
   claude mcp add --transport http mockbench http://<host>:<port>/api/v1/mcp \
     --header "Authorization: Bearer mbk_…"
   ```

   Clients that read an `mcpServers` JSON file can use the panel's JSON tab instead:

   ```json
   {
     "mcpServers": {
       "mockbench": {
         "type": "http",
         "url": "http://<host>:<port>/api/v1/mcp",
         "headers": { "Authorization": "Bearer mbk_…" }
       }
     }
   }
   ```

3. Start the agent and ask it something like "Using Mockbench, call whoami and list my projects."

The address in the command is the one you opened the web UI at, or `MOCKBENCH_HOSTNAME` when the server has one (see [Environment variables](environment-variables.md)). Use a name that stays the same when the machine's IP changes, or the agent's saved config stops working.

When the server has no `MOCKBENCH_HOSTNAME`, `whoami` says so in `server.setupHints`, and the agent can tell you the command that sets one. It cannot run it for you over MCP: no tool reads or changes server settings. On the Mockbench machine, run `bash scripts/setup.sh --set MOCKBENCH_HOSTNAME=<computer-name>.local` (Windows: `scripts\setup.ps1 -Set MOCKBENCH_HOSTNAME=<computer-name>.local`), then `docker compose up -d`. An agent working in that machine's Mockbench folder can do this itself: [AGENTS.md](../../AGENTS.md) tells it how.

## Scopes

| Scope | Lets the agent | Default |
| --- | --- | --- |
| `read` | Read workspaces, projects, routes, cases, versions, deployments and the request log; preview schemas and cases; call deployed mocks | Always on |
| `draft` | Create, edit and delete draft routes, cases and presets; create projects; import; publish a version; flush the cache | On |
| `deploy` | Deploy a version, and so roll back | **Off** |

Without `deploy`, the agent can prepare and publish a version, but a person deploys it: publishing changes nothing anyone sees. Tick `deploy` only for a token you trust to change what everyone on the network gets. An agent never has more access than its user's role: a viewer's token cannot edit, whatever its scopes.

## What the agent can do

- **Discover:** `whoami`, `list_workspaces`, `list_members`, `list_projects`, `get_project_overview`, `get_route`, `get_case`, `list_presets`, `export_project`.
- **Author** (needs `draft`): projects, routes and cases, from a JSON example (Mockbench infers the schema) or a hand-written schema; presets; `import_project`; `preview_schema` and `preview_case` show what a draft would return.
- **Release:** `publish_version` (needs `draft`), `list_versions`, `get_version`, `diff_versions`, `deploy_version` (needs `deploy`), `list_deployments`, `flush_cache`.
- **Test:** `call_mock` sends one request to a deployed mock on this server; `list_requests` reads the request log.

Deletes of draft content, `create_workspace` and `deploy_version` are marked destructive, so the agent's client asks you before running them. Mockbench also tells every agent to ask before deploying, and to say which version and what changed.

Two ready-made prompts appear as slash commands in clients that support MCP prompts:

| Prompt | Arguments | What it does |
| --- | --- | --- |
| `scaffold_api` | `description`, optionally `project` | Plans routes from your description, builds each with an OK case and the usual error cases from examples, previews them and publishes. Asks before deploying |
| `add_error_cases` | `routeId` | Adds the standard 400, 404, 422 and 500 cases that fit one route |

## What an agent cannot do

These endpoints have no MCP tool, and a token cannot call them over REST either (except the probes and the OpenAPI document, which a token can read but no tool uses). They need a person signed in to the web UI.

| Endpoint | Why |
| --- | --- |
| `system.healthz`, `system.readyz` | Infrastructure probes, not useful to an agent |
| `system.openapi` | The tools replace it |
| `auth.register` | Creates identities: people only |
| `auth.login`, `auth.logout` | Credentials: people only. Agents use tokens |
| `auth.changePassword` | Credentials |
| `tokens.list`, `tokens.create`, `tokens.revoke` | An agent must never mint or widen its own access |
| `members.add`, `members.update`, `members.remove` | Changing who has access is a privilege change |
| `workspaces.update`, `workspaces.delete` | Ownership boundary |
| `projects.delete` | Removes versions, deployments and logs for good. Done in the UI |
| `versions.delete` | Destroys history and rollback targets |

The agent also has no way to read server settings, logs or the database, and no tool takes a URL: `call_mock` reaches only this server's own `/mock/<project>/…`.

## When something goes wrong

| The agent reports | Meaning |
| --- | --- |
| `401` when connecting or calling a tool | The token is wrong, expired or revoked. Create a new one and update the agent's config |
| `403 insufficient_scope` | The token lacks a scope (usually `deploy`). Deploy yourself, or create a token with it |
| `403 forbidden` | Your role in that workspace does not allow it |
| `429 rate_limited` | More than 600 requests a minute from one token. It waits and retries |
| `422` with `details` | The input was invalid; the details name what to fix |

**Stop an agent at any time** by revoking its token under **Account → API tokens**. The next call it makes fails with `401`. Versions and deployments record which token made them.
