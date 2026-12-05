// MCP-02: the discovery tools, the server instructions and the resources, over a real listening
// server driven by the SDK's own client, against the RUN-11 demo seed. Each acceptance criterion of
// the spec has a case here, named after it.
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { workspaces } from '../../db/schema'
import { createHooks } from '../../http/hooks'
import { DEMO_SLUG, seedDemo } from '../../seed/demo'
import { testApp } from '../../testing'
import type { TestApp } from '../../testing'
import { DOC_RESOURCES, INSTRUCTIONS } from '../docs'

let t: TestApp
let hooks: ReturnType<typeof createHooks>
let server: Server
let url: string
let origin: string
const clients: Client[] = []

/** Loopback calls to the control plane, apart from the gate's own auth.me and the MCP POSTs. */
let loopback: string[] = []
const realFetch = globalThis.fetch

/** A test app with the given env, listening on an ephemeral port. */
async function boot(env: Record<string, string> = {}) {
  hooks = createHooks()
  t = await testApp({ env, deps: { hooks } })
  server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  origin = `http://127.0.0.1:${port}`
  url = `${origin}/api/v1/mcp`
  return port
}

beforeEach(async () => {
  await boot()
  loopback = []
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input)).pathname
    if (path.startsWith('/api/v1/') && path !== '/api/v1/mcp' && path !== '/api/v1/auth/me') {
      loopback.push(`${init?.method ?? 'GET'} ${path}`)
    }
    return realFetch(input, init)
  })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})))
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await t.drop()
})

async function connect(secret: string) {
  const client = new Client({ name: 'mcp-test', version: '0.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${secret}` } },
  })
  await client.connect(transport)
  clients.push(client)
  return client
}

type CallResult = Awaited<ReturnType<Client['callTool']>>
const textOf = (r: CallResult) => (r.content as { type: string; text: string }[])[0]!.text
const parsed = (r: CallResult) => JSON.parse(textOf(r)) as Record<string, unknown>

/** The demo seed with two cases on each of its three routes, and an editor with a token. */
async function demo() {
  await seedDemo(t.db, hooks)
  const [ws] = await t.db.select().from(workspaces).where(eq(workspaces.slug, 'default'))
  const user = await t.f.createUser()
  await t.f.createMember({ workspaceId: ws!.id, userId: user.id, role: 'editor' })
  const token = await t.token(user.id, { name: 'Claude Code' })
  const rest = (path: string) =>
    t.as().get(`/api/v1${path}`).set('Authorization', `Bearer ${token.secret}`)
  const project = (await rest(`/projects/by-slug/${DEMO_SLUG}`)).body as { id: string }
  const routes = (await rest(`/projects/${project.id}/routes`)).body.items as {
    id: string
    cases: unknown[]
  }[]
  expect(routes).toHaveLength(3)
  // Top every route up to exactly two cases.
  for (const route of routes) {
    for (let n = route.cases.length; n < 2; n++) {
      await t.f.createCase({ routeId: route.id, name: `Server error ${n}`, statusCode: 500 })
    }
  }
  return { ws: ws!, user, token, project, routes, rest }
}

/** A user who belongs to another workspace only. */
async function outsider() {
  const user = await t.f.createUser()
  const ws = await t.f.createWorkspace()
  await t.f.createMember({ workspaceId: ws.id, userId: user.id, role: 'owner' })
  const token = await t.token(user.id)
  return {
    token,
    rest: (path: string) =>
      t.as().get(`/api/v1${path}`).set('Authorization', `Bearer ${token.secret}`),
  }
}

describe('get_project_overview', () => {
  it('accepts a slug or a UUID and makes at most 3 loopback calls for 3 routes with 2 cases each', async () => {
    const { token, project } = await demo()
    const client = await connect(token.secret)

    for (const ref of [DEMO_SLUG, project.id]) {
      loopback = []
      const result = await client.callTool({
        name: 'get_project_overview',
        arguments: { project: ref },
      })
      expect(result.isError).toBeFalsy()
      const out = parsed(result) as {
        project: { id: string; slug: string; activeVersion: unknown }
        routes: { cases: unknown[] }[]
        latestDeployment: { versionLabel: string } | null
        mockBaseUrl: string
      }
      expect(out.project).toMatchObject({ id: project.id, slug: DEMO_SLUG })
      expect(out.project.activeVersion).not.toBeNull()
      expect(out.routes).toHaveLength(3)
      for (const route of out.routes) expect(route.cases).toHaveLength(2)
      expect(out.latestDeployment?.versionLabel).toBe('v1')
      expect(out.mockBaseUrl).toBe(`${origin}/mock/${DEMO_SLUG}`)
      expect(loopback.length, loopback.join('\n')).toBeLessThanOrEqual(3)
    }
  })

  it('uses MOCKBENCH_HOSTNAME for mockBaseUrl when it is set', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await t.drop()
    const port = await boot({ MOCKBENCH_HOSTNAME: 'legion-pc.local' })
    const { token } = await demo()
    const out = parsed(
      await (
        await connect(token.secret)
      ).callTool({ name: 'get_project_overview', arguments: { project: DEMO_SLUG } }),
    )
    expect(out.mockBaseUrl).toBe(`http://legion-pc.local:${port}/mock/${DEMO_SLUG}`)
  })

  it('for a project in a workspace the user does not belong to, returns 404 not_found exactly as REST does', async () => {
    const { project } = await demo()
    const other = await outsider()
    const client = await connect(other.token.secret)

    const restBySlug = await other.rest(`/projects/by-slug/${DEMO_SLUG}`)
    const restById = await other.rest(`/projects/${project.id}`)
    for (const [ref, rest] of [
      [DEMO_SLUG, restBySlug],
      [project.id, restById],
    ] as const) {
      expect(rest.status).toBe(404)
      const result = await client.callTool({
        name: 'get_project_overview',
        arguments: { project: ref },
      })
      expect(result.isError).toBe(true)
      expect(parsed(result)).toEqual({ httpStatus: 404, ...rest.body })
      expect(rest.body.error).toBe('not_found')
    }
  })
})

describe('export_project', () => {
  it('equals GET /projects/:id/export byte for byte (before the output cap)', async () => {
    const { token, project, rest } = await demo()
    const client = await connect(token.secret)
    const restExport = await rest(`/projects/${project.id}/export`)
    expect(restExport.status).toBe(200)

    for (const ref of [DEMO_SLUG, project.id]) {
      const result = await client.callTool({ name: 'export_project', arguments: { project: ref } })
      expect(result.isError).toBeFalsy()
      // REST writes the same pretty JSON plus a trailing newline, so the file diffs well.
      expect(`${textOf(result)}\n`).toBe(restExport.text)
    }
  })
})

describe('list_projects', () => {
  it('passes cursor and nextCursor through', async () => {
    const { ws, token, rest } = await demo()
    for (let i = 0; i < 3; i++) await t.f.createProject({ workspaceId: ws.id })
    const client = await connect(token.secret)

    const first = parsed(
      await client.callTool({ name: 'list_projects', arguments: { workspaceId: ws.id, limit: 2 } }),
    ) as { items: { id: string }[]; nextCursor: string | null }
    const restFirst = (await rest(`/projects?workspaceId=${ws.id}&limit=2`)).body
    expect(first).toEqual(restFirst)
    expect(first.items).toHaveLength(2)
    expect(first.nextCursor).not.toBeNull()

    const second = parsed(
      await client.callTool({
        name: 'list_projects',
        arguments: { workspaceId: ws.id, limit: 2, cursor: first.nextCursor },
      }),
    ) as { items: { id: string }[]; nextCursor: string | null }
    const restSecond = (
      await rest(`/projects?workspaceId=${ws.id}&limit=2&cursor=${first.nextCursor}`)
    ).body
    expect(second).toEqual(restSecond)
    expect(second.items).toHaveLength(2) // demo + 3 created = 4 projects
    expect(second.items.map((p) => p.id)).not.toContain(first.items[0]!.id)
  })
})

describe('the other discovery tools', () => {
  it('list_workspaces lists, or fetches one; list_members lists roles', async () => {
    const { ws, token, user } = await demo()
    const client = await connect(token.secret)
    const all = parsed(await client.callTool({ name: 'list_workspaces', arguments: {} })) as {
      items: { id: string; role: string }[]
    }
    expect(all.items).toEqual([expect.objectContaining({ id: ws.id, role: 'editor' })])
    const one = parsed(
      await client.callTool({ name: 'list_workspaces', arguments: { workspaceId: ws.id } }),
    )
    expect(one).toMatchObject({ id: ws.id, slug: 'default' })
    const members = parsed(
      await client.callTool({ name: 'list_members', arguments: { workspaceId: ws.id } }),
    ) as { items: { userId: string; role: string }[] }
    expect(members.items).toContainEqual(
      expect.objectContaining({ userId: user.id, role: 'editor' }),
    )
  })

  it('get_route returns the route with its full cases, schemas included; get_case one case', async () => {
    const { token, routes } = await demo()
    const client = await connect(token.secret)
    const route = parsed(
      await client.callTool({ name: 'get_route', arguments: { routeId: routes[0]!.id } }),
    ) as { id: string; cases: { id: string; schema: { root: unknown }; statusCode: number }[] }
    expect(route.id).toBe(routes[0]!.id)
    expect(route.cases).toHaveLength(2)
    for (const c of route.cases) expect(c.schema).toHaveProperty('root')
    expect(loopback.filter((l) => l.includes('/routes/'))).toHaveLength(2)

    const one = parsed(
      await client.callTool({ name: 'get_case', arguments: { caseId: route.cases[1]!.id } }),
    )
    expect(one).toEqual(route.cases[1])
  })

  it('list_presets takes a slug; get_route in another workspace is 404 like REST', async () => {
    const { token, project, routes } = await demo()
    await t.f.createPreset({ projectId: project.id, name: 'Alps defaults' })
    const presets = parsed(
      await (
        await connect(token.secret)
      ).callTool({ name: 'list_presets', arguments: { project: DEMO_SLUG } }),
    ) as { items: { name: string }[] }
    expect(presets.items.map((p) => p.name)).toContain('Alps defaults')

    const other = await outsider()
    const rest = await other.rest(`/routes/${routes[0]!.id}`)
    const result = await (
      await connect(other.token.secret)
    ).callTool({ name: 'get_route', arguments: { routeId: routes[0]!.id } })
    expect(result.isError).toBe(true)
    expect(parsed(result)).toEqual({ httpStatus: rest.status, ...rest.body })
  })

  it('every discovery tool is read-only and closed-world', async () => {
    const { token } = await demo()
    const { tools } = await (await connect(token.secret)).listTools()
    const discovery = [
      'list_workspaces',
      'list_members',
      'list_projects',
      'get_project_overview',
      'get_route',
      'get_case',
      'list_presets',
      'export_project',
    ]
    for (const name of discovery) {
      const tool = tools.find((x) => x.name === name)
      expect(tool, name).toBeDefined()
      expect(tool!.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false })
    }
  })
})

describe('instructions and resources', () => {
  it('a client sees the instructions on initialize, and they are at most 350 words', async () => {
    const { token } = await demo()
    const client = await connect(token.secret)
    expect(client.getInstructions()).toBe(INSTRUCTIONS)
    expect(INSTRUCTIONS.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(350)
  })

  it('lists and serves the three docs resources and the project template', async () => {
    const { token } = await demo()
    const client = await connect(token.secret)
    const { resources } = await client.listResources()
    expect(resources.map((r) => r.uri).sort()).toEqual(DOC_RESOURCES.map((d) => d.uri).sort())
    const { resourceTemplates } = await client.listResourceTemplates()
    expect(resourceTemplates.map((r) => r.uriTemplate)).toEqual(['mockbench://projects/{slug}'])
    for (const doc of DOC_RESOURCES) {
      const read = await client.readResource({ uri: doc.uri })
      expect(read.contents[0]).toMatchObject({ mimeType: 'text/markdown', text: doc.text })
    }
  })

  it('reading mockbench://projects/demo returns the same JSON as get_project_overview { project: "demo" }', async () => {
    const { token } = await demo()
    const client = await connect(token.secret)
    const tool = textOf(
      await client.callTool({ name: 'get_project_overview', arguments: { project: DEMO_SLUG } }),
    )
    const read = await client.readResource({ uri: `mockbench://projects/${DEMO_SLUG}` })
    expect(read.contents[0]).toMatchObject({ mimeType: 'application/json' })
    expect((read.contents[0] as { text: string }).text).toBe(tool)
  })

  it('a project resource the caller cannot see is a not-found error', async () => {
    await demo()
    const other = await outsider()
    const client = await connect(other.token.secret)
    await expect(
      client.readResource({ uri: `mockbench://projects/${DEMO_SLUG}` }),
    ).rejects.toMatchObject({ code: -32002 })
  })
})
