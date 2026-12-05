// Exposure coverage (MCP-01): which registry endpoints no tool reaches and no exclusion explains.
// Pure, so the coverage test can feed it a fake registry and prove it catches a new endpoint.
import type { EndpointDef } from '@mockbench/api-contract'

export interface CoverageInput {
  endpoints: readonly Pick<EndpointDef, 'id' | 'tokenScope'>[]
  tools: readonly { name: string; endpoints: readonly string[] }[]
  excluded: Readonly<Record<string, string>>
  /**
   * Endpoints a catalog tool that is not registered yet will reach (AGENT-ACCESS §5.1), so the check
   * holds while MCP-02 … MCP-04 are in progress. Empty once every catalog tool is registered.
   */
  pending?: ReadonlySet<string>
}

export interface CoverageReport {
  /** Registry endpoints reached by no tool, not excluded and not pending. */
  unmapped: string[]
  /** Tool endpoints whose `tokenScope` is `none` (session only): a tool must never reach one. */
  sessionOnly: string[]
  /** Tool endpoints that are not in the registry. */
  unknown: string[]
  /** Exclusions that are also reached by a tool. */
  excludedButReached: string[]
}

export function coverage(input: CoverageInput): CoverageReport {
  const byId = new Map(input.endpoints.map((e) => [e.id, e]))
  const reached = new Set(input.tools.flatMap((t) => t.endpoints))
  const pending = input.pending ?? new Set<string>()
  return {
    unmapped: input.endpoints
      .map((e) => e.id)
      .filter((id) => !reached.has(id) && !(id in input.excluded) && !pending.has(id)),
    sessionOnly: [...reached].filter((id) => byId.get(id)?.tokenScope === 'none'),
    unknown: [...reached].filter((id) => !byId.has(id)),
    excludedButReached: Object.keys(input.excluded).filter((id) => reached.has(id)),
  }
}
