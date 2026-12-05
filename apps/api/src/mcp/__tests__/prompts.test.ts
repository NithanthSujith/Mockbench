// MCP-05: the two prompts (AGENT-ACCESS §7.3), listed and rendered through the SDK's own client.
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { testApp } from '../../testing'
import type { TestApp } from '../../testing'

let t: TestApp
let server: Server
let client: Client

beforeEach(async () => {
  t = await testApp()
  server = await new Promise<Server>((resolve) => {
    const s = t.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const { port } = server.address() as AddressInfo
  const user = await t.f.createUser()
  const token = await t.token(user.id)
  client = new Client({ name: 'mcp-test', version: '0.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/v1/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token.secret}` } },
    }),
  )
})

afterEach(async () => {
  await client.close().catch(() => {})
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await t.drop()
})

const textOf = (r: Awaited<ReturnType<Client['getPrompt']>>) =>
  r.messages.map((m) => (m.content as { text: string }).text).join('\n')

describe('MCP prompts', () => {
  it('prompts/list lists exactly scaffold_api and add_error_cases with their arguments', async () => {
    const { prompts } = await client.listPrompts()
    const shape = prompts.map((p) => ({
      name: p.name,
      args: (p.arguments ?? []).map((a) => `${a.name}${a.required ? '' : '?'}`),
    }))
    expect(shape).toEqual([
      { name: 'scaffold_api', args: ['description', 'project?'] },
      { name: 'add_error_cases', args: ['routeId'] },
    ])
  })

  it.each([
    ['scaffold_api', { description: 'A users API with GET /users/:id' }],
    ['scaffold_api', { description: 'Orders', project: 'shop' }],
    ['add_error_cases', { routeId: '0192f6a0-0000-7000-8000-000000000001' }],
  ])('%s %j mentions preview_case and asking before deploy_version', async (name, args) => {
    const text = textOf(await client.getPrompt({ name, arguments: args }))
    expect(text).toContain('preview_case')
    expect(text).toMatch(/Never call deploy_version.*wait for my explicit go-ahead/)
    for (const value of Object.values(args)) expect(text).toContain(value)
  })

  it('scaffold_api without a project creates one; with a project it reads the overview first', async () => {
    const fresh = textOf(
      await client.getPrompt({ name: 'scaffold_api', arguments: { description: 'x' } }),
    )
    expect(fresh).toContain('create_project')
    const existing = textOf(
      await client.getPrompt({
        name: 'scaffold_api',
        arguments: { description: 'x', project: 'shop' },
      }),
    )
    expect(existing).toContain('get_project_overview')
    expect(existing).not.toContain('create_project')
  })

  it('a missing required argument is an error', async () => {
    await expect(client.getPrompt({ name: 'add_error_cases', arguments: {} })).rejects.toThrow()
  })
})
