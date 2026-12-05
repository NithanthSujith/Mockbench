// The MCP endpoint URLs the "Connect an AI agent" panel offers (AUTH-06, ADR 0023 §11). Like the mock
// base URL (mock-url.ts) they are derived from window.location at runtime, never baked at build
// time. A stable name (MOCKBENCH_HOSTNAME, from system.instance) comes first, because an agent config
// that uses it survives the machine's LAN IP changing; the address the page was opened at comes second.

export const MCP_PATH = '/api/v1/mcp'

export type McpUrlKind = 'stable' | 'current'

export interface McpUrlCandidate {
  kind: McpUrlKind
  label: string
  url: string
}

type Place = Pick<Location, 'protocol' | 'hostname' | 'port' | 'origin'>

/** The candidates, stable name first. `location.port` is '' on the scheme's default port (80). */
export function mcpUrlCandidates(
  hostname: string | null | undefined,
  place: Place = window.location,
): McpUrlCandidate[] {
  const current: McpUrlCandidate = {
    kind: 'current',
    label: 'This address (may change)',
    url: `${place.origin}${MCP_PATH}`,
  }
  const name = hostname?.trim().toLowerCase()
  if (!name) return [current]
  // Opened at the stable name already: one URL, and it is the stable one.
  if (name === place.hostname.toLowerCase())
    return [{ ...current, kind: 'stable', label: 'Stable name' }]
  const port = place.port ? `:${place.port}` : ''
  return [
    { kind: 'stable', label: 'Stable name', url: `${place.protocol}//${name}${port}${MCP_PATH}` },
    current,
  ]
}
