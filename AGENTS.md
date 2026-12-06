# Operating Mockbench

For an AI agent or a person **running** Mockbench: starting it, changing its settings, sharing it
on the LAN. Changing Mockbench's code instead? Read [CLAUDE.md](CLAUDE.md).

Mockbench is a self-hosted mock API server: Docker Compose runs a database, an api and a web
container, and one host port (`PORT`, default 8080) serves the editor UI and the mock endpoints.
**The mock endpoints have no authentication: keep Mockbench on a trusted private network.**

## 1. Start, stop, update

From a checkout (the repository), in its root folder:

```sh
bash scripts/setup.sh          # first time only: writes .env (Windows: scripts\setup.ps1)
docker compose up -d --build   # start, or rebuild after pulling new code
docker compose down            # stop; projects stay in the pgdata volume
```

From a published release (a folder holding `docker-compose.pull.yml`, `.env.example` and
`setup.sh`, no checkout), the same with the pull file:

```sh
bash setup.sh                                       # first time only
bash setup.sh --set MOCKBENCH_VERSION=<tag>         # pin the release you downloaded
docker compose -f docker-compose.pull.yml up -d --wait
docker compose -f docker-compose.pull.yml down
```

To update a release install, `--set MOCKBENCH_VERSION` to the new tag, then run the `up -d` line
again. If port 8080 is already in use, `bash scripts/setup.sh --set PORT=8090` and start again;
the UI is then at `http://localhost:8090`.

## 2. Change a setting

Settings live in `.env` next to the compose file. `.env.example` is the catalog (every setting
with its type, default and meaning); [environment variables](docs/site/environment-variables.md)
is the full reference. Change settings with the setup script rather than by editing `.env`:

```sh
bash scripts/setup.sh --list            # every setting: type, current value, default
bash scripts/setup.sh --list --json     # the same, as JSON
bash scripts/setup.sh --get ALLOW_SIGNUP
bash scripts/setup.sh --set ALLOW_SIGNUP=false LOG_LEVEL=debug
docker compose up -d                    # restart: containers read .env only when they start
```

On Windows: `scripts\setup.ps1 -List`, `-List -Json`, `-Get KEY`, `-Set KEY=VALUE`. In a release
folder drop the `scripts/` prefix and restart with the pull file. `--set` validates every value
first and writes nothing if one is wrong (exit 2, with what it accepts); it changes only the lines
it was given. Editing `.env` by hand works too, but nothing checks it until the api refuses to
start. Secrets are never printed: `--get SESSION_SECRET` is refused, `--list` shows `set`.

## 3. Common tasks

**Set the stable hostname**, so URLs and saved agent configs survive the LAN IP changing.
Most computers answer to `<computer-name>.local` on the LAN:

```sh
bash scripts/setup.sh --set MOCKBENCH_HOSTNAME=<computer-name>.local
docker compose up -d
```

A bare name only: `legion-pc.local`, not `http://legion-pc.local:8080`. Check it from another
machine with `ping <computer-name>.local`.

**Share on the LAN.** Teammates open `http://<LAN-IP>:8080` (or the `.local` name). Find the IP:
macOS `ipconfig getifaddr en0`, Linux `hostname -I`, Windows `ipconfig` (the Wi-Fi or Ethernet
adapter, not a virtual one). If teammates cannot connect, allow inbound TCP on the port in the
host firewall. On Windows, in an administrator PowerShell:

```powershell
New-NetFirewallRule -DisplayName "Mockbench 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private
```

**Close sign-up** once the team has registered:
`bash scripts/setup.sh --set ALLOW_SIGNUP=false`, then `docker compose up -d`.

**Add a teammate.** They register in the web UI first. Then a workspace owner opens the
workspace's **Members** page and adds them by email with a role: `viewer` (read), `editor`
(change, publish, deploy) or `owner` (also members and deletion).

**Connect an AI agent.** In the web UI open **Account → API tokens**, create a token, and copy the
command the **Connect an AI agent** panel shows. It has this shape:

```sh
claude mcp add --transport http mockbench http://<host>:<port>/api/v1/mcp --header "Authorization: Bearer mbk_..."
```

See [Use Mockbench with an AI agent](docs/site/ai-agents.md).

**Rotate the session secret** (signs everyone out of every device):

```sh
bash scripts/setup.sh --set SESSION_SECRET=$(openssl rand -hex 32)
docker compose up -d
```

**See logs:** `docker compose logs api` (add `-f` to follow). Logs are JSON on stdout; there are
no log files.

**Forgotten password:** `docker compose exec api node dist/reset-password.js you@example.com`
prints a new one ([details](docs/site/backup-and-restore.md#losing-access)).

## 4. What an agent must not do

- Expose Mockbench to the internet (port forwarding, a public tunnel, a cloud VM with an open
  port). The mock endpoints have no authentication by design.
- Publish the Postgres port. Only the `web` container publishes one.
- Set `COOKIE_SECURE=true` while Mockbench is served over plain HTTP: nobody can sign in.
- Run `docker compose down -v` or delete the `pgdata` volume: that deletes every project.
- Change `POSTGRES_PASSWORD` on an install that has already started: the database keeps the old
  password and the api cannot connect.
- Print, log or paste secrets (`SESSION_SECRET`, `POSTGRES_PASSWORD`, `mbk_` tokens).

## 5. Developing Mockbench instead?

Read [CLAUDE.md](CLAUDE.md): it holds the rules for changing Mockbench's code.
