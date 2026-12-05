import { Client } from '../apps/api/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js'
import { StreamableHTTPClientTransport } from '../apps/api/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js'
import type { APIRequestContext } from '../apps/web/node_modules/@playwright/test/index.mjs'
import { expect, ORIGIN, test } from './fixtures'
import { API_HEADERS, firstWorkspace, signInAsOwner } from './support/owner'

/**
 * MCP-05: the whole agent loop against the real compose stack, through nginx at
 * http://mockbench.lan.test:<port>/api/v1/mcp. The client is the MCP SDK's own, not a model, so the
 * run is deterministic. Each numbered step is the spec's.
 *
 * The file name must sort after first-release.spec.ts: files run alphabetically on one worker, and the
 * golden loop needs to register the first user itself. As agent.spec.ts it registered OWNER first.
 *
 * The SDK transport's HTTP goes through Playwright's APIRequestContext (a fetch adapter below). That
 * request context resolves mockbench.lan.test like the other specs' Node-side calls (support/lan.ts),
 * carries no cookies, and records every MCP exchange in the trace on failure.
 */

/** A `fetch` for the SDK transport, backed by a cookie-less Playwright request context. */
function fetchVia(api: APIRequestContext): typeof fetch {
  return async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    const res = await api.fetch(url, {
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      data: typeof init?.body === 'string' ? init.body : undefined,
      failOnStatusCode: false,
      maxRedirects: 0,
    })
    const body = await res.body()
    return new Response(body.length > 0 ? body : null, {
      status: res.status(),
      headers: res.headers(),
    })
  }
}

type Called = { isError?: boolean; content: unknown }

/** A connected MCP client plus helpers: `call` returns the parsed result, `run` asserts success. */
async function connect(api: APIRequestContext, secret: string) {
  const client = new Client({ name: 'e2e-agent', version: '0.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/api/v1/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      fetch: fetchVia(api),
    }),
  )
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as Called
    const text = (r.content as { type: string; text: string }[])[0]!.text
    // Tool output is free-form JSON read field by field below; the assertions are the type check.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { isError: r.isError === true, out: JSON.parse(text) as Record<string, any> }
  }
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const { isError, out } = await call(name, args)
    expect(isError, `${name} failed: ${JSON.stringify(out)}`).toBe(false)
    return out
  }
  return { client, call, run }
}

test('an MCP client builds, publishes, deploys, tests and rolls back a mock', async ({
  page,
  playwright,
}) => {
  // 1. Register (or sign in), then create a read+draft token over REST with the session.
  await signInAsOwner(page.context())
  const session = page.context().request
  const workspace = await firstWorkspace(page.context())
  const mint = async (name: string, scopes: string[]) => {
    const res = await session.post('/api/v1/tokens', {
      headers: API_HEADERS,
      data: { name, scopes, expiresInDays: 30 },
    })
    expect(res.status()).toBe(201)
    return (await res.json()) as { token: { id: string }; secret: string }
  }
  const stamp = Date.now().toString(36)
  const draftToken = await mint(`e2e agent ${stamp}`, ['read', 'draft'])
  const deployToken = await mint(`e2e agent deploy ${stamp}`, ['read', 'draft', 'deploy'])
  const api = await playwright.request.newContext()

  try {
    // 2. Connect through nginx.
    const agent = await connect(api, draftToken.secret)

    // 3. whoami
    const me = await agent.run('whoami')
    expect(me.token).toMatchObject({ scopes: ['read', 'draft'] })
    expect(me.workspaces.map((w: { id: string }) => w.id)).toContain(workspace.id)

    // 4. create_project
    const slug = `agent-${stamp}`
    const project = await agent.run('create_project', {
      workspaceId: workspace.id,
      name: 'Agent e2e',
      slug,
    })
    expect(project.slug).toBe(slug)

    // 5. create_route GET /users/:id (with its default "OK" case), and give OK a body.
    const route = await agent.run('create_route', {
      project: slug,
      method: 'GET',
      path: '/users/:id',
    })
    const ok = route.cases[0]
    await agent.run('update_case', { caseId: ok.id, example: { id: 7, name: 'Ada Lovelace' } })

    // 6. create_case 404 and 500 from examples.
    const notFound = await agent.run('create_case', {
      routeId: route.id,
      name: 'Not found',
      statusCode: 404,
      example: { error: 'not_found', message: 'No such user' },
    })
    await agent.run('create_case', {
      routeId: route.id,
      name: 'Server error',
      statusCode: 500,
      example: { error: 'internal', message: 'Something broke' },
    })

    // 7. preview_case
    const preview = await agent.run('preview_case', { caseId: notFound.id })
    expect(preview.statusCode).toBe(404)
    expect(Object.keys(preview.body).sort()).toEqual(['error', 'message'])

    // 8. publish_version
    const v1 = await agent.run('publish_version', { project: slug })
    expect(v1.id).toBeTruthy()

    // 9. deploy_version without the deploy scope: 403, and the active version is unchanged.
    const activeVersion = async () =>
      (await agent.run('get_project_overview', { project: slug })).project.activeVersion
    expect(await activeVersion()).toBeNull()
    const denied = await agent.call('deploy_version', { project: slug, versionId: v1.id })
    expect(denied.isError).toBe(true)
    expect(denied.out).toMatchObject({
      httpStatus: 403,
      error: 'insufficient_scope',
      details: [{ required: 'deploy' }],
    })
    expect(await activeVersion()).toBeNull()

    // 10. A second token with deploy, then deploy_version.
    const deployer = await connect(api, deployToken.secret)
    await deployer.run('deploy_version', { project: slug, versionId: v1.id })
    expect(await activeVersion()).toMatchObject({ id: v1.id })

    // 11. call_mock: the default case, then by status and by case name.
    const byDefault = await deployer.run('call_mock', {
      project: slug,
      method: 'GET',
      path: '/users/7',
    })
    expect(byDefault).toMatchObject({ status: 200, mockError: false })
    expect(Object.keys(byDefault.body).sort()).toEqual(['id', 'name'])
    const byStatus = await deployer.run('call_mock', {
      project: slug,
      method: 'GET',
      path: '/users/7',
      status: 404,
    })
    expect(byStatus).toMatchObject({ status: 404, mockError: false })
    const byCase = await deployer.run('call_mock', {
      project: slug,
      method: 'GET',
      path: '/users/7',
      case: 'Server error',
    })
    expect(byCase).toMatchObject({ status: 500, mockError: false })

    // 12. list_requests shows the three calls (the log is written within about a second).
    await expect
      .poll(async () => {
        const log = await deployer.run('list_requests', { project: slug })
        return (log.items as { statusCode: number }[]).map((r) => r.statusCode)
      })
      .toEqual([500, 404, 200])

    // 13. Publish a change, deploy it, roll back: call_mock answers with the old body again.
    await agent.run('update_case', {
      caseId: ok.id,
      example: { id: 7, name: 'Ada Lovelace', email: 'ada@example.test' },
    })
    const v2 = await agent.run('publish_version', { project: slug })
    await deployer.run('deploy_version', { project: slug, versionId: v2.id })
    const get = () => deployer.run('call_mock', { project: slug, method: 'GET', path: '/users/7' })
    expect(Object.keys((await get()).body).sort()).toEqual(['email', 'id', 'name'])
    await deployer.run('deploy_version', { project: slug, versionId: v1.id })
    expect((await get()).body).toEqual(byDefault.body)

    // 14. Revoke the token: the next call fails with HTTP 401.
    const revoked = await session.delete(`/api/v1/tokens/${deployToken.token.id}`, {
      headers: API_HEADERS,
    })
    expect(revoked.status()).toBe(204)
    // The SDK's StreamableHTTPError carries the HTTP status as `code`.
    const after = await deployer.client.callTool({ name: 'whoami', arguments: {} }).catch((e) => e)
    expect(after).toMatchObject({ code: 401, message: expect.stringContaining('unauthenticated') })
  } finally {
    for (const t of [draftToken, deployToken]) {
      await session.delete(`/api/v1/tokens/${t.token.id}`, { headers: API_HEADERS })
    }
    await api.dispose()
  }
})
