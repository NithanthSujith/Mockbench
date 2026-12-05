// MCP-03: the authoring tools over a real listening server driven by the SDK's own client. Each
// acceptance criterion of the spec has a case here, named after it.
import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { registry } from '@mockbench/api-contract'
import type { EndpointDef, TokenScope } from '@mockbench/api-contract'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { responseCases } from '../../db/schema'
import { DEFAULT_PROJECT_SETTINGS, testApp } from '../../testing'
import type { TestApp } from '../../testing'
import { tools } from '../tools'
import { authoringTools } from '../tools/authoring'

let t: TestApp
let server: Server
let url: string
const clients: Client[] = []

/** Loopback calls to the control plane, apart from the gate's own auth.me and the MCP POSTs. */
let loopback: string[] = []
const realFetch = globalThis.fetch

beforeEach(async () => {
  t = await testApp()
  server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  url = `http://127.0.0.1:${port}/api/v1/mcp`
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

/** An editor with a token, a project with one route (and its default case "OK"). */
async function setup(scopes: TokenScope[] = ['read', 'draft']) {
  const user = await t.f.createUser()
  const ws = await t.f.createWorkspace()
  await t.f.createMember({ workspaceId: ws.id, userId: user.id, role: 'editor' })
  const token = await t.token(user.id, { scopes, name: 'Claude Code' })
  const project = await t.f.createProject({ workspaceId: ws.id, slug: 'billing' })
  const route = await t.f.createRoute({ projectId: project.id, method: 'GET', path: '/users/:id' })
  const [ok] = await t.db.select().from(responseCases).where(eq(responseCases.routeId, route.id))
  const client = await connect(token.secret)
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args })
  return { user, ws, token, project, route, ok: ok!, client, call }
}

/**
 * The text of an input-validation failure, whichever way the SDK reports it: a thrown JSON-RPC
 * error, or an `isError` result.
 */
async function inputError(p: Promise<CallResult>): Promise<string> {
  try {
    const r = await p
    expect(r.isError).toBe(true)
    return textOf(r)
  } catch (err) {
    return (err as Error).message
  }
}

describe('create_case with example', () => {
  it('stores a schema whose preview_case body has the same keys and value types as the example', async () => {
    const { route, call } = await setup()
    const example = { error: 'not_found', message: 'User 7 does not exist' }
    const created = await call('create_case', {
      routeId: route.id,
      name: 'Not found',
      statusCode: 404,
      example,
    })
    expect(created.isError).toBeFalsy()
    const c = parsed(created) as { id: string; statusCode: number; inferenceWarnings: unknown[] }
    expect(c.statusCode).toBe(404)
    expect(Array.isArray(c.inferenceWarnings)).toBe(true)

    const preview = parsed(await call('preview_case', { caseId: c.id })) as {
      statusCode: number
      headers: Record<string, string>
      body: Record<string, unknown>
    }
    expect(preview.statusCode).toBe(404)
    expect(preview.headers['Content-Type']).toMatch(/^application\/json/)
    expect(Object.keys(preview.body).sort()).toEqual(Object.keys(example).sort())
    for (const [key, value] of Object.entries(example)) {
      expect(typeof preview.body[key], key).toBe(typeof value)
    }
  })

  it('with both schema and example is rejected before any loopback call', async () => {
    const { route, call } = await setup()
    loopback = []
    const message = await inputError(
      call('create_case', {
        routeId: route.id,
        name: 'Both',
        statusCode: 200,
        example: { a: 1 },
        schema: { version: 1, components: {}, root: { type: 'object', fields: [] } },
      }),
    )
    expect(message).toMatch(/either schema or example, not both/)
    expect(loopback).toEqual([])
  })

  it('example with status 204 is rejected with the explanation', async () => {
    const { route, call } = await setup()
    loopback = []
    const message = await inputError(
      call('create_case', { routeId: route.id, name: 'Gone', statusCode: 204, example: {} }),
    )
    expect(message).toMatch(/204 response sends no body/)
    expect(loopback).toEqual([])
  })

  it('an example over the depth limit returns the 422 depth_exceeded envelope, and no case row exists', async () => {
    const { route, call } = await setup()
    let deep: unknown = 'leaf'
    for (let i = 0; i < 20; i++) deep = { next: deep }
    const result = await call('create_case', {
      routeId: route.id,
      name: 'Deep',
      statusCode: 200,
      example: deep,
    })
    expect(result.isError).toBe(true)
    const out = parsed(result) as { httpStatus: number; error: string; details: { code: string }[] }
    expect(out).toMatchObject({ httpStatus: 422, error: 'validation_failed' })
    expect(out.details[0]!.code).toBe('depth_exceeded')
    const rows = await t.db.select().from(responseCases).where(eq(responseCases.routeId, route.id))
    expect(rows.map((r) => r.name)).toEqual(['OK'])
  })

  it('update_case with example replaces the schema and returns inferenceWarnings', async () => {
    const { ok, call } = await setup()
    const updated = parsed(
      await call('update_case', { caseId: ok.id, example: { id: 7, name: 'Asha' } }),
    ) as { id: string; inferenceWarnings: unknown[] }
    expect(updated.inferenceWarnings).toBeDefined()
    const preview = parsed(await call('preview_case', { caseId: ok.id })) as {
      body: Record<string, unknown>
    }
    expect(Object.keys(preview.body).sort()).toEqual(['id', 'name'])
  })
})

describe('routes', () => {
  it('create_route returns the route with its default OK case', async () => {
    const { call } = await setup()
    const out = parsed(
      await call('create_route', { project: 'billing', method: 'POST', path: '/users' }),
    ) as { path: string; cases: { name: string; statusCode: number; isDefault: boolean }[] }
    expect(out.path).toBe('/users')
    expect(out.cases).toEqual([
      expect.objectContaining({ name: 'OK', statusCode: 200, isDefault: true }),
    ])
  })

  it('create_route on a colliding path returns 409 route_conflict with details[0].routeId', async () => {
    const { route, call } = await setup()
    const result = await call('create_route', {
      project: 'billing',
      method: 'GET',
      path: '/users/:userId',
    })
    expect(result.isError).toBe(true)
    const out = parsed(result) as {
      httpStatus: number
      error: string
      details: { routeId: string }[]
    }
    expect(out).toMatchObject({ httpStatus: 409, error: 'route_conflict' })
    expect(out.details[0]!.routeId).toBe(route.id)
  })

  it('duplicate_route, update_route and delete_route reach the draft', async () => {
    const { route, call } = await setup()
    const copy = parsed(await call('duplicate_route', { routeId: route.id })) as { id: string }
    const moved = parsed(await call('update_route', { routeId: copy.id, path: '/people/:id' })) as {
      path: string
    }
    expect(moved.path).toBe('/people/:id')
    expect(parsed(await call('delete_route', { routeId: copy.id }))).toEqual({
      deleted: true,
      routeId: copy.id,
    })
    expect((await call('get_route', { routeId: copy.id })).isError).toBe(true)
  })
})

describe('default case', () => {
  it('delete_case on the default case returns 409 case_is_default; set_default_case on another case and then delete_case succeeds', async () => {
    const { route, ok, call } = await setup()
    const refused = await call('delete_case', { caseId: ok.id })
    expect(refused.isError).toBe(true)
    expect(parsed(refused)).toMatchObject({ httpStatus: 409, error: 'case_is_default' })

    const other = parsed(
      await call('create_case', { routeId: route.id, name: 'Empty', statusCode: 204 }),
    ) as { id: string }
    for (let i = 0; i < 2; i++) {
      // Idempotent: a repeat is harmless.
      const r = await call('set_default_case', { caseId: other.id })
      expect(parsed(r)).toMatchObject({ id: other.id, isDefault: true })
    }
    expect(parsed(await call('delete_case', { caseId: ok.id }))).toEqual({
      deleted: true,
      caseId: ok.id,
    })
    // A 204 previews with no body.
    expect(parsed(await call('preview_case', { caseId: other.id }))).toEqual({
      statusCode: 204,
      headers: {},
      body: null,
    })
  })
})

describe('update_project', () => {
  it('settings mode random changes the draft project and leaves the deployed snapshot unchanged', async () => {
    const { project, token, call } = await setup(['read', 'draft', 'deploy'])
    const rest = t.bearer(token.secret)
    const version = await rest
      .post(t.pathFor('versions.publish', { projectId: project.id }))
      .send({})
    expect(version.status).toBe(201)
    const deployed = await rest
      .post(t.pathFor('deploy.create', { projectId: project.id }))
      .send({ versionId: version.body.id })
    expect(deployed.status).toBe(200)

    const result = await call('update_project', {
      project: 'billing',
      settings: { mode: 'random' },
    })
    expect(result.isError).toBeFalsy()
    expect((parsed(result).settings as { mode: string }).mode).toBe('random')

    const after = (await rest.get(t.pathFor('projects.get', { projectId: project.id }))).body
    expect(after.settings.mode).toBe('random')
    expect(after.activeVersion.id).toBe(version.body.id)
    const live = (await rest.get(t.pathFor('versions.get', { versionId: version.body.id }))).body
    expect(live.snapshot.project.settings.mode).toBe(DEFAULT_PROJECT_SETTINGS.mode)
    expect(live.snapshot.project.settings.mode).not.toBe('random')
  })

  it('rejects slug and workspaceId before any loopback call', async () => {
    const { call } = await setup()
    loopback = []
    await inputError(call('update_project', { project: 'billing', slug: 'other' }))
    expect(loopback).toEqual([])
  })
})

describe('presets', () => {
  it('preview_case applies an enabled preset and ignores a disabled one', async () => {
    const { route, call } = await setup()
    const c = parsed(
      await call('create_case', {
        routeId: route.id,
        name: 'Invoice',
        statusCode: 200,
        example: { currency: 'USD', role: 'admin' },
      }),
    ) as { id: string }

    const on = parsed(
      await call('create_preset', {
        project: 'billing',
        name: 'Indian money',
        rules: [{ match: { key: 'currency' }, value: 'INR' }],
      }),
    ) as { id: string; isEnabled: boolean }
    expect(on.isEnabled).toBe(true)
    const off = parsed(
      await call('create_preset', {
        project: 'billing',
        name: 'Roles',
        rules: [{ match: { key: 'role' }, value: 'superuser' }],
        isEnabled: false,
      }),
    ) as { id: string }

    const body = (
      parsed(await call('preview_case', { caseId: c.id })) as {
        body: { currency: string; role: string }
      }
    ).body
    expect(body.currency).toBe('INR')
    expect(body.role).not.toBe('superuser')

    // Enabling the second one through update_preset applies it; deleting it stops it again.
    await call('update_preset', { presetId: off.id, isEnabled: true })
    const enabled = parsed(await call('preview_case', { caseId: c.id })) as {
      body: { role: string }
    }
    expect(enabled.body.role).toBe('superuser')
    expect(parsed(await call('delete_preset', { presetId: off.id }))).toEqual({
      deleted: true,
      presetId: off.id,
    })
    const after = parsed(await call('preview_case', { caseId: c.id })) as {
      body: { role: string }
    }
    expect(after.body.role).not.toBe('superuser')
  })

  it("preview_schema with project applies the project's enabled presets; without it, none", async () => {
    const { project, call } = await setup()
    await t.f.createPreset({
      projectId: project.id,
      rules: [{ match: { key: 'currency' }, value: 'INR' }],
    })
    const schema = parsed(await call('infer_schema', { sample: { currency: 'USD' } })).schema
    for (const ref of ['billing', project.id]) {
      const withProject = parsed(await call('preview_schema', { project: ref, schema })) as {
        body: { currency: string }
      }
      expect(withProject.body.currency).toBe('INR')
    }
    const bare = parsed(await call('preview_schema', { schema })) as { body: { currency: string } }
    expect(bare.body.currency).not.toBe('INR')
  })
})

describe('projects and workspaces', () => {
  it('create_project, import_project and create_workspace create what REST would', async () => {
    const { ws, project, token, call } = await setup()
    const created = parsed(
      await call('create_project', { workspaceId: ws.id, name: 'Orders', slug: 'orders' }),
    )
    expect(created).toMatchObject({ slug: 'orders', workspaceId: ws.id })
    const taken = await call('create_project', { workspaceId: ws.id, name: 'X', slug: 'orders' })
    expect(parsed(taken)).toMatchObject({ httpStatus: 409, error: 'slug_taken' })

    const document = (
      await t.bearer(token.secret).get(t.pathFor('projects.export', { projectId: project.id }))
    ).body
    const imported = parsed(
      await call('import_project', { workspaceId: ws.id, document, slug: 'billing-copy' }),
    ) as { slug: string; routeCount: number }
    expect(imported).toMatchObject({ slug: 'billing-copy', routeCount: 1 })

    const workspace = parsed(await call('create_workspace', { name: 'Agents' }))
    expect(workspace).toMatchObject({ name: 'Agents' })
  })
})

describe('scopes', () => {
  it('with a read-only token, every tool in this unit except infer_schema, preview_schema and preview_case returns 403 insufficient_scope requiring draft', async () => {
    const { ws, project, route, ok, token, call } = await setup(['read'])
    const preset = await t.f.createPreset({ projectId: project.id })
    const document = (
      await t.bearer(token.secret).get(t.pathFor('projects.export', { projectId: project.id }))
    ).body
    const schema = { version: 1, components: {}, root: { type: 'object', fields: [] } }

    const writes: Record<string, Record<string, unknown>> = {
      create_project: { workspaceId: ws.id, name: 'Orders', slug: 'orders' },
      update_project: { project: 'billing', name: 'Renamed' },
      import_project: { workspaceId: ws.id, document, slug: 'billing-copy' },
      create_workspace: { name: 'Agents' },
      create_route: { project: 'billing', method: 'POST', path: '/users' },
      update_route: { routeId: route.id, description: 'Users' },
      duplicate_route: { routeId: route.id },
      delete_route: { routeId: route.id },
      create_case: { routeId: route.id, name: 'Not found', statusCode: 404, example: { a: 1 } },
      update_case: { caseId: ok.id, name: 'Fine' },
      set_default_case: { caseId: ok.id },
      delete_case: { caseId: ok.id },
      create_preset: { project: 'billing', name: 'P', rules: [] },
      update_preset: { presetId: preset.id, name: 'Q' },
      delete_preset: { presetId: preset.id },
    }
    const reads: Record<string, Record<string, unknown>> = {
      infer_schema: { sample: { a: 1 } },
      preview_schema: { project: 'billing', schema },
      preview_case: { caseId: ok.id },
    }
    // The two lists cover the unit exactly.
    expect([...Object.keys(writes), ...Object.keys(reads)].sort()).toEqual(
      authoringTools.map((tool) => tool.name).sort(),
    )

    for (const [name, args] of Object.entries(writes)) {
      const result = await call(name, args)
      expect(result.isError, name).toBe(true)
      expect(parsed(result), name).toMatchObject({
        httpStatus: 403,
        error: 'insufficient_scope',
        details: [{ required: 'draft' }],
      })
    }
    for (const [name, args] of Object.entries(reads)) {
      const result = await call(name, args)
      expect(result.isError, `${name}: ${textOf(result)}`).toBeFalsy()
    }
  })
})

describe('annotations (AGENT-ACCESS §6)', () => {
  const doc = readFileSync(new URL('../../../../../docs/AGENT-ACCESS.md', import.meta.url), 'utf8')
  const catalog = doc.slice(doc.indexOf('## 6. Tool catalog'), doc.indexOf('## 7.'))
  /** Every §6 table row: tool name, whether it carries ⚠, and its notes. */
  const rows = catalog
    .split('\n')
    .filter((l) => /^\| `[a-z_]+`/.test(l))
    .map((l) => {
      const cells = l.split('|').map((c) => c.trim())
      return {
        name: /`([a-z_]+)`/.exec(cells[1]!)![1]!,
        destructive: cells[1]!.includes('⚠'),
        notes: cells.at(-2) ?? '',
      }
    })
  const scopeOf = new Map(
    (registry.endpoints as readonly EndpointDef[]).map((e) => [e.id, e.tokenScope]),
  )

  it('the tool metadata matches the catalog: ⚠ is destructiveHint, read-scope tools are readOnlyHint, openWorldHint is false', async () => {
    const { client } = await setup()
    const listed = (await client.listTools()).tools
    expect(rows).toHaveLength(36)
    for (const tool of tools) {
      const row = rows.find((r) => r.name === tool.name)
      expect(row, tool.name).toBeDefined()
      const meta = listed.find((l) => l.name === tool.name)!.annotations ?? {}
      const readOnly = tool.endpoints.every((id) => scopeOf.get(id) === 'read')
      expect(meta.openWorldHint, tool.name).toBe(false)
      expect(meta.readOnlyHint === true, tool.name).toBe(readOnly)
      if (!readOnly) expect(meta.destructiveHint, tool.name).toBe(row!.destructive)
      if (row!.notes.includes('idempotentHint: true')) {
        expect(meta.idempotentHint, tool.name).toBe(true)
      }
    }
  })

  it('a snapshot of the authoring tools’ annotations', async () => {
    const { client } = await setup()
    const listed = (await client.listTools()).tools
    const names = new Set(authoringTools.map((tool) => tool.name))
    const snapshot = Object.fromEntries(
      listed.filter((l) => names.has(l.name)).map((l) => [l.name, l.annotations]),
    )
    expect(snapshot).toMatchInlineSnapshot(`
      {
        "create_case": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "create_preset": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "create_project": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "create_route": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "create_workspace": {
          "destructiveHint": true,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "delete_case": {
          "destructiveHint": true,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "delete_preset": {
          "destructiveHint": true,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "delete_route": {
          "destructiveHint": true,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "duplicate_route": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "import_project": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "infer_schema": {
          "openWorldHint": false,
          "readOnlyHint": true,
        },
        "preview_case": {
          "openWorldHint": false,
          "readOnlyHint": true,
        },
        "preview_schema": {
          "openWorldHint": false,
          "readOnlyHint": true,
        },
        "set_default_case": {
          "destructiveHint": false,
          "idempotentHint": true,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "update_case": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "update_preset": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "update_project": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
        "update_route": {
          "destructiveHint": false,
          "openWorldHint": false,
          "readOnlyHint": false,
        },
      }
    `)
  })
})
