# Architecture decision records

One file per decision that a later session might be tempted to relitigate. Short: context, decision, consequences, what would make us revisit. Numbered in the order written; never renumbered. A superseded ADR stays and gets `Status: superseded by NNNN`.

New decisions arise under `docs/WORKFLOW.md` rule 5: stop, ask, record here, amend the spec.

| # | Decision | Status |
| --- | --- | --- |
| 0001 | Express 5 over Fastify | accepted |
| 0002 | Drizzle over Prisma | accepted |
| 0003 | DB sessions over JWT | accepted |
| 0004 | Project-level versions, not per-route | accepted |
| 0005 | Bake responses at publish | accepted |
| 0006 | Header-based case selection | accepted |
| 0007 | No Redis | accepted |
| 0008 | MIT license | accepted |
| 0009 | Dark mode only | accepted |
| 0010 | OpenAPI import deferred past v1 | accepted |
| 0011 | Two planes in one process | accepted |
| 0012 | Deterministic, legible generation by default | accepted |
| 0013 | PostgreSQL, not SQLite | accepted |
| 0014 | Path-prefixed mock URLs (`/mock/<slug>`) | accepted |
| 0015 | Contract-first: Zod endpoint registry | proposed (this planning session) |
| 0016 | Zod 4 | accepted |
| 0017 | Phase 2 rulings | accepted |
| 0018 | Data-plane load failures, preflight and read-only builder | accepted |
| 0019 | Control-plane rate limit raised to 600 per minute | accepted |
| 0020 | Release rulings: changesets, commit lint, RUN-12 dropped, password reset | accepted |
| 0021 | Baked-size cap: 422, top 10 largest cases, fixed 64 MiB | accepted |
| 0022 | Design audit rulings: contrast, link style, loading, layout | accepted |
| 0023 | AI agent access: MCP at `/api/v1/mcp`, API tokens, scopes, session-only endpoints | accepted |
| 0024 | MCP router: whoami through auth.me, token check per tool call, loopback port | accepted |
| 0025 | AUTH-06: clipboard fallback copies with execCommand, stable-address note is inline text | accepted |

Template:

    # NNNN — Title
    Status: accepted | proposed | superseded by NNNN      Date: YYYY-MM-DD
    ## Context
    ## Decision
    ## Consequences
    ## Revisit if
