// whoami (AGENT-ACCESS §6.1): who the token belongs to, what it may do, and where the mocks live.
// The agent is told to call it first.
import { z } from 'zod'
import { defineTool } from '../tool'

interface Instance {
  version: string
  hostname: string | null
}

/** `http://<host>[:port]/mock`: MOCKBENCH_HOSTNAME when set, else the MCP request's own host. */
export function mockBaseUrl(
  hostname: string | null,
  requestHost: string | undefined,
  protocol: string,
): string | null {
  const port = requestHost ? /:(\d+)$/.exec(requestHost)?.[1] : undefined
  const host = hostname ? (port ? `${hostname}:${port}` : hostname) : requestHost
  return host ? `${protocol}://${host}/mock` : null
}

export const whoami = defineTool({
  name: 'whoami',
  title: 'Who am I',
  description:
    'Call this first. Returns the signed-in user, their workspaces with roles, this token\'s name, scopes and expiry, the server version, and mockBaseUrl (where deployed mocks are served). The scopes decide which tools will work: "draft" to edit, "deploy" to deploy.',
  input: z.strictObject({}),
  annotations: { readOnlyHint: true, openWorldHint: false },
  endpoints: ['auth.me', 'system.instance'],
  async run(_input, ctx) {
    const instance = (await ctx.client.call('system.instance')) as Instance
    const { user, workspaces, token } = ctx.caller
    return {
      user,
      workspaces: workspaces.map(({ id, name, slug, role }) => ({ id, name, slug, role })),
      token: token ? { name: token.name, scopes: token.scopes, expiresAt: token.expiresAt } : null,
      server: { version: instance.version, hostname: instance.hostname },
      mockBaseUrl: mockBaseUrl(instance.hostname, ctx.requestHost, ctx.requestProtocol),
    }
  },
})
