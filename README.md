# Mockbench

A self-hosted mock API server: your team defines routes and response shapes in a web UI, publishes a version, and anyone on the network calls the endpoints over plain HTTP. There is no hosted version, and there never will be.

![The Mockbench editor. The routes of a project are listed on the left, a route's response case and its schema builder fill the middle, and the generated response, its mock headers and a ready-made curl command are on the right.](docs/images/editor.png)

> **Mockbench has no authentication on its mock URLs: anyone who can reach the port can call every published project. It is built for a trusted private network (a laptop, an office LAN) and must never be exposed to the internet.**

## Quickstart

You need **Docker** with Compose v2 and nothing else — no Node, no pnpm, no database to install. The images are multi-arch, so Intel, Apple Silicon and arm64 Linux all work.

```sh
git clone https://github.com/NithanthSujith/Mockbench.git && cd Mockbench
bash scripts/setup.sh
docker compose up
```

That is the whole thing. `setup.sh` asks three questions — which port to use, a session secret and a database password — and writes a `.env` for you. Press **Enter** at either secret and it generates a strong random one, which is what most people want; type your own if you prefer. It never overwrites an existing `.env`, so it is safe to re-run.

On Windows, use `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1` if you are not in Git Bash. For an unattended install (CI, a provisioning script) use `bash scripts/setup.sh --defaults`, which asks nothing and generates both secrets.

> **Why the extra step?** `SESSION_SECRET` is the one setting with no safe default — it keys the hash of every session token, and shipping a known value would mean every Mockbench install shared it. Compose refuses to start without it, so if you skip the script you get a clear error rather than an insecure instance.

### Open it

Open **http://localhost:8080** (or whichever port you chose), register — the first account becomes the owner of the `Default` workspace — and you are in. The editor and the mock endpoints share that one port: the UI at `/`, the control API at `/api/v1/…`, the mocks at `/mock/<project-slug>/…`.

### Run a published release instead

To run prebuilt images without cloning anything:

```sh
mkdir mockbench && cd mockbench

B=https://github.com/NithanthSujith/Mockbench/releases/download/v0.1.1
curl -LO          $B/docker-compose.pull.yml
curl -L -o .env.example $B/default.env.example
curl -LO          $B/setup.sh

bash setup.sh                                  # writes .env, with generated secrets
bash setup.sh --set MOCKBENCH_VERSION=v0.1.1   # pins the version: see below

docker compose -f docker-compose.pull.yml up -d --wait
```

Three things about those commands are easy to get wrong:

- The environment sample is attached to the release as **`default.env.example`**, not `.env.example`. GitHub will not serve a release asset whose name begins with a dot; the content is the same file, which is why the command above saves it back under its real name for `setup.sh` to read.
- **Pin `MOCKBENCH_VERSION`.** Without it `docker-compose.pull.yml` pulls `:latest`, which moves with every stable release, so a later `pull` would upgrade you without asking. Prereleases never move `latest`; to run one, set its tag here. Pick a tag from the [releases page](https://github.com/NithanthSujith/Mockbench/releases).
- Set `MOCKBENCH_VERSION` **after** the first `setup.sh` run: that run creates `.env`, and `--set` changes one line of an existing `.env` (it stops with a message if there is none). To upgrade later, `--set` the new tag and run the `up -d` line again.

The images are public, so no `docker login` is needed.

### Other settings

Everything else has a sensible default. The ones people change most often:

| Variable          | Default | Why you would change it                                                               |
| ----------------- | ------- | ------------------------------------------------------------------------------------- |
| `PORT`            | `8080`  | The single host port serving the UI, the control API and the mocks.                   |
| `ALLOW_SIGNUP`    | `true`  | Set to `false` once your team has accounts, so strangers on the LAN cannot register.  |
| `SEED_DEMO`       | `true`  | Seeds the published `demo` project on an empty database. `false` starts with nothing. |
| `MOCK_RATE_LIMIT` | unset   | Requests per minute per IP on `/mock`. Unset means unlimited.                         |

Change one with the setup script, which validates the value and touches only that line of `.env`, then restart:

```sh
bash scripts/setup.sh --list                     # every setting, its value and default
bash scripts/setup.sh --set ALLOW_SIGNUP=false   # Windows: scripts\setup.ps1 -Set ALLOW_SIGNUP=false
docker compose up -d
```

Every variable is documented in [environment variables](docs/site/environment-variables.md). Running Mockbench with an AI agent's help, or asking one to change a setting? Point it at [AGENTS.md](AGENTS.md).

### Make your first call

You do not have to build anything to make a first call. On an empty database Mockbench seeds a published `demo` project:

```sh
curl http://localhost:8080/mock/demo/users
```

<!-- smoke:begin demo-users -->

```json
[
  { "id": 1, "name": "name-1", "email": "email-1@example.com", "role": "role-1", "isActive": true },
  { "id": 2, "name": "name-2", "email": "email-2@example.com", "role": "role-2", "isActive": true },
  { "id": 3, "name": "name-3", "email": "email-3@example.com", "role": "role-3", "isActive": true }
]
```

<!-- smoke:end -->

Every project can define several named response cases per route. Ask for one with a header:

```sh
curl -i -H 'X-Mock-Case: Not found' http://localhost:8080/mock/demo/users/3
```

<!-- smoke:begin demo-user-not-found -->

```json
{ "message": "User not found" }
```

<!-- smoke:end -->

That response is a `404`, and it carries `X-Mock-Version`, `X-Mock-Route` and `X-Mock-Case` headers telling you which version, route and case answered. See [case selection and headers](docs/site/case-selection-and-headers.md).

### Stop it

```sh
docker compose down      # stop, keep your projects
docker compose down -v   # also delete the database volume
```

If you started from a published release, add `-f docker-compose.pull.yml` to both. Your data lives in one volume, `pgdata`; see [backup and restore](docs/site/backup-and-restore.md).

## What it does

- **Routes and cases.** Define `GET /users/:id` once, then add named response cases (`Found`, `Not found`, `Rate limited`) each with its own status code, headers and delay.
- **A visual schema builder.** Describe a response as a typed tree, or paste a JSON example and let Mockbench infer the tree. A live preview shows the output as you edit.
- **Legible generated data.** Values are a pure function of field name, type and position: `role` becomes `"role-1"`, a list of three becomes `branch_list-1`, `branch_list-2`, `branch_list-3`. You can read a payload and know which field you are looking at. See [schema format and generation](docs/site/schema-and-generation.md).
- **Presets.** Project-level rules that give fields domain-looking values (`currency` is always `"EUR"`, `sku` follows `SKU-00001`) without editing every route.
- **Published on purpose.** Editing never changes what your consumers see. You publish an immutable version, deploy it, and roll back to an earlier one in one step. Versions can be diffed.
- **A request log.** Every call to a project is recorded and shown live, so you can see what a client actually sent.
- **Team-shared.** Workspaces, members and roles (owner, editor, viewer) on one instance.
- **Browser-friendly.** CORS is on by default and preflight requests are answered before routes are matched.

## Run it on your LAN

Everyone on your network can use the same instance. The containers listen on all interfaces and Docker publishes the port on all interfaces of the host, so nothing needs configuring beyond starting it. Teammates open:

```
http://<this-machine's-LAN-IP>:8080
```

For example `http://192.168.1.24:8080`. The address the browser used is the address Mockbench shows in its `curl` snippets and base URLs, so it works from whichever machine you are on. Nothing is hardcoded to `localhost`.

**Find this machine's LAN IP**

| System  | Command                                                                |
| ------- | ---------------------------------------------------------------------- |
| macOS   | `ipconfig getifaddr en0` (Wi-Fi) or `ipconfig getifaddr en1`           |
| Linux   | `hostname -I` (first address) or `ip -4 route get 1.1.1.1`             |
| Windows | `ipconfig` and read the IPv4 Address of your Wi-Fi or Ethernet adapter |

Skip virtual adapters (VMware, WSL, Hyper-V, Docker); they are not reachable from other machines.

**You may need to allow the port through the host firewall.** If a teammate cannot connect but `http://localhost:8080` works for you, the host firewall is the usual cause. Allow inbound TCP on the port (8080 by default): Windows Defender Firewall (_Inbound Rules, New Rule, Port_), macOS _System Settings, Network, Firewall_ (allow Docker), or on Linux for example `sudo ufw allow 8080/tcp`.

**Changing the port:** `bash scripts/setup.sh --set PORT=9090`, then run `docker compose up -d` again; use that port in the URL.

**Docker Desktop (macOS and Windows) and client IPs:** requests reach the containers through Docker's virtual network, so the request log and any per-IP limit may show a gateway address (such as `192.168.65.1` or `172.x.x.x`) instead of the caller's real LAN IP. On Linux with the default bridge network the real address is kept.

**Before you share the instance:** if you ran `scripts/setup.sh`, your `SESSION_SECRET` and `POSTGRES_PASSWORD` are already unique to this install — check `docker compose logs api` for a `SESSION_SECRET` warning, which means a placeholder is still in use. Consider `ALLOW_SIGNUP=false` once your team has accounts. The session cookie is not marked `Secure`, because plain HTTP on a LAN IP must work; set `COOKIE_SECURE=true` only if you put HTTPS in front. Do not publish the port to the internet: the mock URLs take no authentication by design.

**Forgot a password?** There is no reset email. From the host, run `docker compose exec api node dist/reset-password.js you@example.com`; it prints a new password and signs that user out everywhere. See [Backup and restore](docs/site/backup-and-restore.md#losing-access).

## Stable address

A laptop's LAN IP changes when it joins another network or its DHCP lease runs out, and every bookmark, app config and AI agent config that used the IP stops working. Give teammates a name instead:

- **`<hostname>.local`.** macOS, most Linux desktops and Windows 10/11 answer to their computer name plus `.local` on the local network (mDNS), so `http://legion-pc.local:8080` keeps working whatever the IP. `scripts/setup.sh` and `scripts/setup.ps1` propose this name and store it as `MOCKBENCH_HOSTNAME` in `.env`. The "Connect an AI agent" panel then puts it first in the commands it shows. Check it from another machine with `ping legion-pc.local`; some guest Wi-Fi and corporate networks block mDNS.
- **A DHCP reservation** for a box that runs Mockbench permanently. In your router's admin page, reserve an IP for the machine's MAC address. The IP then never changes, and you can also give it a name in the office DNS if you have one.
- **Otherwise,** open the web UI at whatever address works today. The UI, its `curl` snippets and the connect panel are built from the address in the browser, so they are always right for that session; only configs saved elsewhere need updating when it changes.

## Use with an AI agent

Coding agents such as Claude Code can build, publish and test your mocks over [MCP](https://modelcontextprotocol.io), at `/api/v1/mcp` on the same port as the UI. The agent runs on your machine and connects in with a personal API token. Mockbench makes no outbound calls and runs no model itself.

1. Open **Account → API tokens**, choose **New token**, keep the default scopes (`read`, `draft`) and create it. The secret (`mbk_…`) is shown once.
2. The **Connect an AI agent** panel shows the command with the secret filled in. Copy and run it:

   ```bash
   claude mcp add --transport http mockbench http://legion-pc.local:8080/api/v1/mcp \
     --header "Authorization: Bearer mbk_…"
   ```

   The panel also has a JSON `mcpServers` snippet for other clients.

3. Ask the agent for what you want. An abridged, illustrative session:

   ```
   > Mock a users API on Mockbench: GET /users/:id with a 404 and a 500 case.

   ● mockbench - whoami
   ● mockbench - create_project (slug: "users")
   ● mockbench - create_route (GET /users/:id)
   ● mockbench - update_case "OK" from an example
   ● mockbench - create_case "Not found" (404), "Server error" (500)
   ● mockbench - preview_case ×3
   ● mockbench - publish_version → v1

   Published v1 with GET /users/:id (OK, Not found, Server error). Deploying makes it
   live for everyone on the network; your token has no deploy scope, so deploy v1 from
   the Versions screen, or give me a token with "deploy" and say so.
   ```

   Once a version is deployed, the agent checks it with `call_mock` and reads `list_requests`. The `scaffold_api` and `add_error_cases` prompts appear as slash commands in clients that support MCP prompts.

| Scope    | Lets the agent                                                                                  | Default   |
| -------- | ----------------------------------------------------------------------------------------------- | --------- |
| `read`   | Read projects, routes, cases, versions and the request log; preview drafts; call deployed mocks | Always on |
| `draft`  | Create, edit and delete draft routes, cases and presets; create and import projects; publish    | On        |
| `deploy` | Deploy a version, and so roll back. It changes what everyone on the network gets                | **Off**   |

An agent can never create tokens, change members, delete a project or a version, or sign anyone in: those stay in the web UI. Revoke the token to stop it at once. The full list is in [Use Mockbench with an AI agent](docs/site/ai-agents.md).

**Tokens protect the control plane only. They do not make Mockbench safe to expose to the internet:** the mock URLs still take no authentication.

## Examples

[`examples/`](examples/README.md) holds three ready-made projects (`*.mockbench.json`) and sample request payloads: a shop API that shares one component between routes, a small CRUD API, and a payments API full of error cases for testing retry code.

## Documentation

Everything is in [`docs/site/`](docs/site/index.md) as plain Markdown, readable offline:

- [Getting started](docs/site/getting-started.md)
- [Concepts: workspace, project, route, case, version](docs/site/concepts.md)
- [Schema format and generation rules](docs/site/schema-and-generation.md)
- [Case selection and headers](docs/site/case-selection-and-headers.md)
- [Environment variables](docs/site/environment-variables.md)
- [Backup and restore](docs/site/backup-and-restore.md)
- [Use Mockbench with an AI agent](docs/site/ai-agents.md)

## Architecture

One Node process serves two planes, behind an nginx container that also serves the single-page app:

```
browser / curl ──> web (nginx, host port 8080) ──┬── /            the React app
                                                 ├── /api/v1/*    control plane ─┐
                                                 └── /mock/*      data plane ────┤
                                                                api (Express 5) ─┴──> db (PostgreSQL 16)
```

- **Control plane** (`/api/v1/*`): authenticated, validated against a shared contract, the only thing that writes.
- **Data plane** (`/mock/<slug>/*`): unauthenticated and read-only. It answers from an in-process cache of the deployed version and does not query the database while serving a request.
- **One shared schema library** (`packages/schema-core`) defines the response format, the validator and the generator. It runs in the browser for the live preview and in the API at publish time, so the preview matches what is served.
- **One volume**, `pgdata`. Logs go to stdout. Postgres is not published to the host.

The product design is in `docs/DESIGN.md` and the HTTP contract in `docs/API-CONTRACT.md`.

## How it compares

- **Mockoon** is desktop-first and single-user. Mockbench is a shared server with accounts and one URL for the whole team.
- **WireMock** is a JVM server configured with JSON or Java. Mockbench is configured in a UI and runs in two small containers.
- **Prism** serves a mock from an OpenAPI document and has no UI. Mockbench has a UI and no document is needed, but it cannot import an OpenAPI file yet.
- **json-server** serves a JSON file you write and has no response schemas. Mockbench generates data from a typed schema and keeps versions.
- **Beeceptor** is a hosted, paid service. Mockbench is self-hosted only.

The honest differentiator is the combination: team-shared, versioned and published on purpose, with generated data you can read. If you already have an OpenAPI document and want a mock from it with no UI, Prism does that today and Mockbench does not yet. This is a summary of each tool's main mode, and those tools keep changing.

## Developing

```sh
pnpm install
cp .env.example .env
echo 'DATABASE_URL=postgres://mock:mock@127.0.0.1:5432/mockserver' >> .env
docker compose -f docker-compose.dev.yml up -d --wait   # Postgres on 127.0.0.1 only
pnpm db:migrate
pnpm dev                                                 # API on :3000, UI on :5173 (proxies /api and /mock)
```

Setup, checks, specs, commit and changeset rules are in [CONTRIBUTING.md](CONTRIBUTING.md). `pnpm --filter @mockbench/web dev:mock` serves the UI with fake data and no backend.

The standing rules for contributors and AI agents are in `CLAUDE.md`; the design is in `docs/DESIGN.md`. The checks CI runs are `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` and `pnpm build`.

## License

MIT, see `LICENSE`.
