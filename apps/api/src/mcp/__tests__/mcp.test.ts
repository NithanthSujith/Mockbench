// MCP-01: the /api/v1/mcp router over a real listening server, driven by the SDK's own client.
// Each acceptance criterion of the spec has a case here, named after it.
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { apiTokens } from '../../db/schema'
import { testApp } from '../../testing'
import type { TestApp } from '../../testing'
import type { TokenScope } from '@mockbench/api-contract'
import pkg from '../../../package.json' with { type: 'json' }
import { defineTool } from '../tool'
import type { ToolDef } from '../tool'

interface Running {
  t: TestApp
  url: string
  server: Server
}

const running: Running[] = []
const clients: Client[] = []
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close().catch(() => {})))
  for (const r of running.splice(0)) {
    await new Promise<void>((resolve) => r.server.close(() => resolve()))
    await r.t.drop()
  }
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function start(mcpTools?: readonly ToolDef<any>[], env: Record<string, string> = {}) {
  const t = await testApp({ env, deps: { mcpTools } })
  const server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  const r = { t, server, url: `http://127.0.0.1:${port}/api/v1/mcp` }
  running.push(r)
  return r
}

async function connect(url: string, secret: string) {
  const client = new Client({ name: 'mcp-test', version: '0.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${secret}` } },
  })
  await client.connect(transport)
  clients.push(client)
  return client
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0' },
  },
}

function post(url: string, headers: Record<string, string>, body: unknown = initialize) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

function parsed(result: Awaited<ReturnType<Client['callTool']>>) {
  const content = result.content as { type: string; text: string }[]
  return JSON.parse(content[0]!.text) as Record<string, unknown>
}

/** A user who is editor in one workspace, with a token of the given scopes. */
async function agentUser(t: TestApp, scopes: TokenScope[] = ['read', 'draft']) {
  const user = await t.f.createUser()
  const ws = await t.f.createWorkspace()
  await t.f.createMember({ workspaceId: ws.id, userId: user.id, role: 'editor' })
  const token = await t.token(user.id, { scopes, name: 'Claude Code' })
  return { user, ws, token }
}

describe('MCP router (MCP-01)', () => {
  it('a client with a valid token lists whoami and gets user, workspaces with roles, scopes and server.version', async () => {
    const { t, url } = await start(undefined, { MOCKBENCH_HOSTNAME: 'legion-pc.local' })
    const { user, ws, token } = await agentUser(t)
    const client = await connect(url, token.secret)

    const listed = await client.listTools()
    expect(listed.tools.map((x) => x.name)).toContain('whoami')

    const out = parsed(await client.callTool({ name: 'whoami', arguments: {} }))
    expect(out.user).toMatchObject({ id: user.id, email: user.email })
    expect(out.workspaces).toEqual([{ id: ws.id, name: ws.name, slug: ws.slug, role: 'editor' }])
    // whoami and the MCP server info report the released api version, never the 0.0.0 placeholder.
    expect(pkg.version).not.toBe('0.0.0')
    expect((out.server as { version: string }).version).toBe(pkg.version)
    expect(client.getServerVersion()?.version).toBe(pkg.version)
    expect(out.token).toMatchObject({ name: 'Claude Code', scopes: ['read', 'draft'] })
    const port = new URL(url).port
    expect(out.mockBaseUrl).toBe(`http://legion-pc.local:${port}/mock`)
    expect((out.server as { setupHints: string[] }).setupHints).toEqual([])
  })

  it('whoami returns the hostname hint in server.setupHints when MOCKBENCH_HOSTNAME is unset (OPS-01)', async () => {
    const { t, url } = await start()
    const { token } = await agentUser(t)
    const client = await connect(url, token.secret)
    const out = parsed(await client.callTool({ name: 'whoami', arguments: {} }))
    const server = out.server as { hostname: string | null; setupHints: string[] }
    expect(server.hostname).toBeNull()
    expect(server.setupHints).toHaveLength(1)
    expect(server.setupHints[0]).toMatch(/^MOCKBENCH_HOSTNAME is not set/)
    expect(server.setupHints[0]).toContain(
      'bash scripts/setup.sh --set MOCKBENCH_HOSTNAME=<name>.local',
    )
    expect(server.setupHints[0]).toContain(
      'scripts\\setup.ps1 -Set MOCKBENCH_HOSTNAME=<name>.local',
    )
    expect(server.setupHints[0]).toContain('mockbench://docs/configuration')
  })

  it("mockbench://docs/configuration contains documentation only, never this server's values (OPS-01)", async () => {
    const secret = 'distinctive-secret-7d3f9a1c-never-shown'
    const { t, url } = await start(undefined, {
      SESSION_SECRET: secret,
      MOCKBENCH_HOSTNAME: 'distinctive-host-41b2.local',
    })
    const { token } = await agentUser(t)
    const client = await connect(url, token.secret)
    const read = await client.readResource({ uri: 'mockbench://docs/configuration' })
    const text = (read.contents[0] as { text: string }).text
    expect(text).toContain('MOCKBENCH_HOSTNAME')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('distinctive-host-41b2')
  })

  it('auth.me with a token carries the token; with a session it does not', async () => {
    const { t } = await start()
    const { user, token } = await agentUser(t)
    const viaToken = await t.bearer(token.secret).get('/api/v1/auth/me')
    t.assertContract('auth.me', viaToken)
    expect(viaToken.body.token).toEqual({
      id: token.tokenId,
      name: 'Claude Code',
      scopes: ['read', 'draft'],
      expiresAt: null,
    })
    const viaSession = await t.as(await t.session(user.id)).get('/api/v1/auth/me')
    t.assertContract('auth.me', viaSession)
    expect(viaSession.body).not.toHaveProperty('token')
  })

  it('no Authorization header gives 401 with WWW-Authenticate: Bearer', async () => {
    const { url } = await start()
    const res = await post(url, {})
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe('Bearer')
    expect(await res.json()).toMatchObject({ error: 'unauthenticated', details: [] })
  })

  it('a revoked token fails at initialize with 401', async () => {
    const { t, url } = await start()
    const { token } = await agentUser(t)
    await t.db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(eq(apiTokens.id, token.tokenId))
    const res = await post(url, { Authorization: `Bearer ${token.secret}` })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe('Bearer')
  })

  it('a request carrying only a session cookie gets 401', async () => {
    const { t, url } = await start()
    const { user } = await agentUser(t)
    const session = await t.session(user.id)
    const res = await post(url, { Cookie: session.cookie, 'X-Mockbench-Client': 'web' })
    expect(res.status).toBe(401)
  })

  it('GET /api/v1/mcp gives 405', async () => {
    const { t, url } = await start()
    const { token } = await agentUser(t)
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token.secret}` } })
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
  })

  it('a control-plane 403 insufficient_scope surfaces as a tool error with httpStatus 403 and details[0].required', async () => {
    // The real create_workspace (MCP-03): a draft-scope write.
    const { t, url } = await start()
    const { token } = await agentUser(t, ['read'])
    const client = await connect(url, token.secret)
    const result = await client.callTool({
      name: 'create_workspace',
      arguments: { name: 'Agents' },
    })
    expect(result.isError).toBe(true)
    const out = parsed(result)
    expect(out).toMatchObject({ httpStatus: 403, error: 'insufficient_scope' })
    expect((out.details as { required: string }[])[0]!.required).toBe('draft')
  })

  it('output over 100 KB returns truncated: true', async () => {
    const big = defineTool({
      name: 'export_project',
      title: 'Big',
      description: 'test',
      input: z.strictObject({}),
      annotations: { readOnlyHint: true },
      endpoints: [],
      run: async () => ({ blob: 'x'.repeat(150 * 1024) }),
    })
    const { t, url } = await start([big])
    const { token } = await agentUser(t)
    const client = await connect(url, token.secret)
    const out = parsed(await client.callTool({ name: 'export_project', arguments: {} }))
    expect(out.truncated).toBe(true)
    expect(String(out.hint)).toMatch(/Narrow/)
  })

  it('each tool call logs exactly one plane: mcp line with tokenId, sharing its request id with the loopback call', async () => {
    const { t, url } = await start()
    const { token } = await agentUser(t)
    const client = await connect(url, token.secret)
    t.logs.lines.length = 0
    await client.callTool({ name: 'whoami', arguments: {} })

    const mcpLines = t.logs.lines.filter((l) => l.plane === 'mcp')
    expect(mcpLines).toHaveLength(1)
    const line = mcpLines[0]!
    expect(line).toMatchObject({ tool: 'whoami', tokenId: token.tokenId, outcome: 'ok' })
    expect(line).not.toHaveProperty('arguments')
    const loopback = t.logs.lines.find((l) => l.msg === 'request' && l.path === '/api/v1/instance')
    expect(loopback?.requestId).toBe(line.requestId)
  })
})
