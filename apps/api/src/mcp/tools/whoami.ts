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

/**
 * Things the server's operator could fix, each saying how (OPS-01). Built from what system.instance
 * already returns, so no server setting crosses the API. Empty when there is nothing to say.
 */
export function setupHints(instance: Instance): string[] {
  const hints: string[] = []
  if (!instance.hostname) {
    hints.push(
      "MOCKBENCH_HOSTNAME is not set, so mockBaseUrl uses the address you connected with and saved agent configs break if this machine's IP changes. On the Mockbench host run `bash scripts/setup.sh --set MOCKBENCH_HOSTNAME=<name>.local` (Windows: `scripts\\setup.ps1 -Set MOCKBENCH_HOSTNAME=<name>.local`), then `docker compose up -d`. See mockbench://docs/configuration.",
    )
  }
  return hints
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
      server: {
        version: instance.version,
        hostname: instance.hostname,
        setupHints: setupHints(instance),
      },
      mockBaseUrl: mockBaseUrl(instance.hostname, ctx.requestHost, ctx.requestProtocol),
    }
  },
})
