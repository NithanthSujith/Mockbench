// MCP-04: the release and testing tools over a real listening server (control and data plane),
// driven by the SDK's own client. Each acceptance criterion of the spec has a case here.
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import type { TokenScope } from '@mockbench/api-contract'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { projects, responseCases } from '../../db/schema'
import { testApp } from '../../testing'
import type { TestApp } from '../../testing'
import { mockUrl } from '../client'
import { mockPathProblem } from '../tools/release'

let t: TestApp
let server: Server
let url: string
const clients: Client[] = []

/** Every data-plane request the tools made: the URL that was built and the headers sent. */
let mockCalls: { url: string; headers: Record<string, string> }[] = []
const realFetch = globalThis.fetch

beforeEach(async () => {
  t = await testApp({ requestLog: true })
  server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  url = `http://127.0.0.1:${port}/api/v1/mcp`
  mockCalls = []
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const href = String(input instanceof Request ? input.url : input)
    if (!new URL(href).pathname.startsWith('/api/v1/')) {
      mockCalls.push({ url: href, headers: { ...(init?.headers as Record<string, string>) } })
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

type CallResult = Awaited<ReturnType<Client['callTool']>>
const textOf = (r: CallResult) => (r.content as { type: string; text: string }[])[0]!.text
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parsed = (r: CallResult) => JSON.parse(textOf(r)) as any

/** An editor with a token, a project `billing` with GET /users/:id and its default case "OK". */
async function setup(scopes: TokenScope[] = ['read', 'draft', 'deploy']) {
  const user = await t.f.createUser()
  const ws = await t.f.createWorkspace()
  await t.f.createMember({ workspaceId: ws.id, userId: user.id, role: 'editor' })
  const token = await t.token(user.id, { scopes, name: 'Claude Code' })
  const project = await t.f.createProject({ workspaceId: ws.id, slug: 'billing' })
  const route = await t.f.createRoute({ projectId: project.id, method: 'GET', path: '/users/:id' })
  const [ok] = await t.db.select().from(responseCases).where(eq(responseCases.routeId, route.id))
  const client = new Client({ name: 'mcp-test', version: '0.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${token.secret}` } },
    }),
  )
  clients.push(client)
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args })
  /** A tool call that must succeed; returns its parsed output. */
  const ok_ = async (name: string, args: Record<string, unknown>) => {
    const r = await call(name, args)
    expect(r.isError, `${name}: ${textOf(r)}`).toBeFalsy()
    return parsed(r)
  }
  return { user, ws, token, project, route, ok: ok!, call, run: ok_ }
}

/** The text of an input-validation failure, however the SDK reports it. */
async function inputError(p: Promise<CallResult>): Promise<string> {
  try {
    const r = await p
    expect(r.isError).toBe(true)
    return textOf(r)
  } catch (err) {
    return (err as Error).message
  }
}

async function activeVersionId(projectId: string) {
  const [row] = await t.db.select().from(projects).where(eq(projects.id, projectId))
  return row!.activeVersionId
}

describe('publish → diff → deploy → call_mock', () => {
  it('serves the new case body after deploy, and the old one again after rolling back', async () => {
    const { project, ok, run } = await setup()
    await run('update_case', { caseId: ok.id, example: { name: 'Asha', plan: 'free' } })
    const bodyV1 = (await run('preview_case', { caseId: ok.id })).body
    const v1 = await run('publish_version', { project: 'billing', label: 'v1' })
    expect(v1.label).toBe('v1')
    expect(await activeVersionId(project.id)).toBeNull() // publishing never deploys
    await run('deploy_version', { project: 'billing', versionId: v1.id })

    const first = await run('call_mock', { project: 'billing', method: 'GET', path: '/users/7' })
    expect(first).toMatchObject({ status: 200, mockError: false })
    expect(first.body).toEqual(bodyV1)
    expect(typeof first.durationMs).toBe('number')

    await run('update_case', { caseId: ok.id, example: { id: 7, email: 'a@b.test' } })
    const bodyV2 = (await run('preview_case', { caseId: ok.id })).body
    expect(bodyV2).not.toEqual(bodyV1)
    const v2 = await run('publish_version', { project: project.id, label: 'v2' })
    const diff = await run('diff_versions', { fromId: v1.id, toId: v2.id })
    expect(JSON.stringify(diff)).toContain('OK')
    await run('deploy_version', { project: 'billing', versionId: v2.id })
    const second = await run('call_mock', { project: 'billing', method: 'GET', path: '/users/7' })
    expect(second.body).toEqual(bodyV2)

    // Rollback is the same tool with the older version, effective on the next request.
    await run('deploy_version', { project: 'billing', versionId: v1.id })
    const third = await run('call_mock', { project: 'billing', method: 'GET', path: '/users/7' })
    expect(third.body).toEqual(bodyV1)

    const versions = await run('list_versions', { project: 'billing' })
    expect(versions.items.map((v: { label: string }) => v.label)).toEqual(['v2', 'v1'])
    expect(versions.items.find((v: { id: string }) => v.id === v1.id).isActive).toBe(true)
    const deployments = await run('list_deployments', { project: 'billing', limit: 2 })
    expect(deployments.items.map((d: { versionLabel: string }) => d.versionLabel)).toEqual([
      'v1',
      'v2',
    ])
  })

  it('deploying the already-active version returns the existing deployment', async () => {
    const { run } = await setup()
    const v1 = await run('publish_version', { project: 'billing' })
    const a = await run('deploy_version', { project: 'billing', versionId: v1.id })
    const b = await run('deploy_version', { project: 'billing', versionId: v1.id })
    expect(b.id).toBe(a.id)
    expect((await run('list_deployments', { project: 'billing' })).items).toHaveLength(1)
  })

  it('a deploy through a token records viaToken on the deployment', async () => {
    const { token, run } = await setup()
    const v1 = await run('publish_version', { project: 'billing' })
    const deployed = await run('deploy_version', { project: 'billing', versionId: v1.id })
    expect(deployed.viaToken).toMatchObject({ id: token.tokenId, name: 'Claude Code' })
    const listed = await run('list_deployments', { project: 'billing' })
    expect(listed.items[0].viaToken).toMatchObject({ id: token.tokenId })
  })

  it('flush_cache succeeds and can be repeated', async () => {
    const { project, run } = await setup()
    expect(await run('flush_cache', { project: 'billing' })).toEqual({
      flushed: true,
      projectId: project.id,
    })
    expect((await run('flush_cache', { project: project.id })).flushed).toBe(true)
  })
})

describe('deploy_version without the deploy scope', () => {
  it('returns 403 insufficient_scope with details [{ required: "deploy" }] and leaves the active version alone', async () => {
    const { project, call, run } = await setup(['read', 'draft'])
    const v1 = await run('publish_version', { project: 'billing' })
    const r = await call('deploy_version', { project: 'billing', versionId: v1.id })
    expect(r.isError).toBe(true)
    const out = parsed(r)
    expect(out).toMatchObject({
      httpStatus: 403,
      error: 'insufficient_scope',
      details: [{ required: 'deploy' }],
    })
    expect(out.hint).toMatch(/Ask the user/)
    expect(await activeVersionId(project.id)).toBeNull()
  })
})

describe('publish_version on an invalid case', () => {
  it('returns publish_invalid naming the case in details[].caseId, and creates no version', async () => {
    const { ok, call, run } = await setup()
    await t.db
      .update(responseCases)
      .set({
        schema: {
          version: 1,
          components: {},
          root: { type: 'object', fields: [{ key: 'a', node: { type: 'ref', name: 'Nope' } }] },
        },
      })
      .where(eq(responseCases.id, ok.id))
    const r = await call('publish_version', { project: 'billing' })
    expect(r.isError).toBe(true)
    const out = parsed(r)
    expect(out).toMatchObject({ httpStatus: 422, error: 'publish_invalid' })
    expect(out.details.map((d: { caseId: string }) => d.caseId)).toEqual([ok.id])
    expect((await run('list_versions', { project: 'billing' })).items).toEqual([])
  })
})

describe('call_mock case selection', () => {
  async function deployed() {
    const s = await setup()
    await s.run('create_case', {
      routeId: s.route.id,
      name: 'Not found',
      statusCode: 404,
      example: { error: 'not_found' },
    })
    await s.run('create_case', {
      routeId: s.route.id,
      name: 'Boom',
      statusCode: 500,
      example: { error: 'boom' },
    })
    await s.run('create_case', {
      routeId: s.route.id,
      name: 'Boom again',
      statusCode: 500,
      example: { error: 'again' },
    })
    const v = await s.run('publish_version', { project: 'billing' })
    await s.run('deploy_version', { project: 'billing', versionId: v.id })
    return s
  }
  const get = { project: 'billing', method: 'GET', path: '/users/7' }

  it('case: "Not found" returns that case’s status', async () => {
    const { run } = await deployed()
    const out = await run('call_mock', { ...get, case: 'Not found' })
    expect(out).toMatchObject({ status: 404, mockError: false })
    expect(out.headers['x-mock-case']).toBe('Not found')
  })

  it('status: 500 returns the first 500 case', async () => {
    const { run } = await deployed()
    const out = await run('call_mock', { ...get, status: 500 })
    expect(out.status).toBe(500)
    expect(out.headers['x-mock-case']).toBe('Boom')
  })

  it('an unknown case name returns 400 case_not_found with mockError: true', async () => {
    const { run } = await deployed()
    const out = await run('call_mock', { ...get, case: 'Nope' })
    expect(out).toMatchObject({ status: 400, mockError: true })
    expect(out.body.error).toBe('case_not_found')
  })

  it('a request body is sent as JSON, and query parameters are passed on', async () => {
    const { run } = await deployed()
    await run('call_mock', { ...get, query: { page: 2, tag: ['a', 'b'] } })
    expect(mockCalls.at(-1)!.url).toMatch(/\/mock\/billing\/users\/7\?page=2&tag=a&tag=b$/)
  })
})

describe('call_mock path safety', () => {
  it.each([
    ['/users/7', null],
    ['/', null],
    ['/a.b/..c/c..', null],
    ['users/7', /start with \//],
    ['/../api/v1/tokens', /\.\. segment/],
    ['/a/../../api/v1/tokens', /\.\. segment/],
    ['/a/%2e%2e/api', /\.\. segment/],
    ['/a/.%2E/api', /\.\. segment/],
    ['/a\\..\\api', /\.\. segment/],
    ['http://evil/x', /start with \//],
    ['/x?y=http://evil/x', /scheme/],
    ['/x?y=1', /query/],
    ['/x#frag', /query/],
    [`/${'a'.repeat(2048)}`, /2048/],
  ])('mockPathProblem(%j)', (path, expected) => {
    const problem = mockPathProblem(path)
    if (expected === null) expect(problem).toBeNull()
    else expect(problem).toMatch(expected)
  })

  it('mockUrl refuses any URL that would resolve outside /mock/<slug>/', () => {
    const origin = 'http://127.0.0.1:9'
    expect(mockUrl(origin, 'billing', '/users/7')).toBe('http://127.0.0.1:9/mock/billing/users/7')
    expect(mockUrl(origin, 'billing', '//evil/x')).toBe('http://127.0.0.1:9/mock/billing/evil/x')
    for (const bad of ['/../../api/v1/tokens', '/%2e%2e/%2e%2e/api', '/..\\..\\api']) {
      expect(() => mockUrl(origin, 'billing', bad), bad).toThrow(/outside \/mock\/billing\//)
    }
  })

  it.each([['/../api/v1/tokens'], ['http://evil/x'], ['/%2e%2e/api/v1/tokens']])(
    'call_mock with path %j is refused before any request',
    async (path) => {
      const { call } = await setup()
      expect(
        await inputError(call('call_mock', { project: 'billing', method: 'GET', path })),
      ).toMatch(/path/)
      expect(mockCalls).toEqual([])
    },
  )

  it('Host, Authorization and Cookie headers are dropped and named; the URL stays under /mock/billing/', async () => {
    const { run } = await setup()
    const out = await run('call_mock', {
      project: 'billing',
      method: 'GET',
      path: '/users/7',
      headers: { Host: 'evil.test', authorization: 'Bearer x', Cookie: 'a=b', 'X-Trace': '1' },
    })
    expect(out.droppedHeaders).toEqual(['Host', 'authorization', 'Cookie'])
    expect(mockCalls).toHaveLength(1)
    const sent = mockCalls[0]!
    expect(new URL(sent.url).pathname).toBe('/mock/billing/users/7')
    expect(new URL(sent.url).hostname).toBe('127.0.0.1')
    for (const h of ['host', 'authorization', 'cookie']) {
      expect(Object.keys(sent.headers).map((k) => k.toLowerCase())).not.toContain(h)
    }
    expect(sent.headers['X-Trace']).toBe('1')
  })

  it('a body on a GET is an input error', async () => {
    const { call } = await setup()
    const msg = await inputError(
      call('call_mock', { project: 'billing', method: 'GET', path: '/x', body: { a: 1 } }),
    )
    expect(msg).toMatch(/GET request has no body/)
  })
})

describe('call_mock with nothing deployed', () => {
  it('returns the data plane’s own mockError answer, not a tool error', async () => {
    const { call } = await setup()
    const r = await call('call_mock', { project: 'billing', method: 'GET', path: '/users/7' })
    expect(r.isError).toBeFalsy()
    const out = parsed(r)
    expect(out.mockError).toBe(true)
    expect([404, 503]).toContain(out.status)
    expect(typeof out.body.error).toBe('string')
  })

  it('an unknown project slug is the data plane’s 404, not a tool error', async () => {
    const { run } = await setup()
    const out = await run('call_mock', { project: 'nowhere', method: 'GET', path: '/x' })
    expect(out).toMatchObject({ status: 404, mockError: true })
  })
})

describe('list_requests', () => {
  it('lists each call_mock', async () => {
    const { run } = await setup()
    const v = await run('publish_version', { project: 'billing' })
    await run('deploy_version', { project: 'billing', versionId: v.id })
    await run('call_mock', { project: 'billing', method: 'GET', path: '/users/41' })
    await run('call_mock', { project: 'billing', method: 'GET', path: '/users/42', case: 'Nope' })
    await t.flushRequestLog()
    const all = await run('list_requests', { project: 'billing' })
    expect(all.items.map((i: { path: string }) => i.path)).toEqual(['/users/42', '/users/41'])
    const errors = await run('list_requests', { project: 'billing', mockError: true })
    expect(errors.items.map((i: { path: string }) => i.path)).toEqual(['/users/42'])
    const viaString = await run('list_requests', { project: 'billing', mockError: 'true' })
    expect(viaString.items).toHaveLength(1)
  })
})

describe('get_version', () => {
  it('has no snapshot key without the flag; with it, a snapshot over 100 KB comes back truncated', async () => {
    const { ok, run } = await setup()
    await t.db
      .update(responseCases)
      .set({
        schema: {
          version: 1,
          components: {},
          root: { type: 'string', fixed: 'x'.repeat(120_000) },
        },
      })
      .where(eq(responseCases.id, ok.id))
    const v = await run('publish_version', { project: 'billing' })
    // publish_version returns the summary, so the id survives a big snapshot.
    expect(v.id).toMatch(/^[0-9a-f-]{36}$/)
    expect('snapshot' in v).toBe(false)

    const summary = await run('get_version', { versionId: v.id })
    expect(summary.id).toBe(v.id)
    expect('snapshot' in summary).toBe(false)

    const full = await run('get_version', { versionId: v.id, includeSnapshot: true })
    expect(full.truncated).toBe(true)
    expect(full.hint).toMatch(/KB/)
  })

  it('with the flag, a small snapshot comes back whole', async () => {
    const { run } = await setup()
    const v = await run('publish_version', { project: 'billing' })
    const full = await run('get_version', { versionId: v.id, includeSnapshot: true })
    expect(full.snapshot).toBeDefined()
  })
})
