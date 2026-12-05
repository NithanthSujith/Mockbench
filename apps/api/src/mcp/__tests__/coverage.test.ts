// MCP-01 coverage: every registry endpoint is reached by a tool or excluded with a reason, the
// exclusion list equals AGENT-ACCESS §5.2, and no tool reaches a session-only endpoint.
import { readFileSync } from 'node:fs'
import { registry } from '@mockbench/api-contract'
import type { EndpointDef } from '@mockbench/api-contract'
import { describe, expect, it } from 'vitest'
import { coverage } from '../coverage'
import { EXCLUDED } from '../excluded'
import { CATALOG, tools } from '../tools'

const endpoints = registry.endpoints as readonly EndpointDef[]
const doc = readFileSync(new URL('../../../../../docs/AGENT-ACCESS.md', import.meta.url), 'utf8')

/** The table rows of one `### 5.x` section: [endpoint ids, tool names]. */
function section(heading: string): { ids: string[]; tools: string[] }[] {
  const start = doc.indexOf(`### ${heading}`)
  const end = doc.indexOf('\n### ', start + 1)
  return doc
    .slice(start, end)
    .split('\n')
    .filter((l) => /^\| `/.test(l))
    .map((l) => {
      const cells = l.split('|').map((c) => c.trim())
      const ticks = (cell = '') => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
      return { ids: ticks(cells[1]), tools: ticks(cells[3]) }
    })
}

const exposed = section('5.1 Exposed')
const notExposed = section('5.2 Not exposed').flatMap((r) => r.ids)
const registered = tools.map((t) => t.name)

describe('MCP coverage', () => {
  it('every registry endpoint is reached by a tool or in EXCLUDED with a reason', () => {
    const report = coverage({ endpoints, tools, excluded: EXCLUDED })
    expect(report.unmapped).toEqual([])
    expect(report.unknown).toEqual([])
    expect(report.excludedButReached).toEqual([])
    for (const reason of Object.values(EXCLUDED)) expect(reason.length).toBeGreaterThan(0)
  })

  it('EXCLUDED equals AGENT-ACCESS §5.2 exactly', () => {
    expect(Object.keys(EXCLUDED).sort()).toEqual([...notExposed].sort())
  })

  it('docs/site/ai-agents.md lists exactly the AGENT-ACCESS §5.2 exclusions', () => {
    const site = readFileSync(
      new URL('../../../../../docs/site/ai-agents.md', import.meta.url),
      'utf8',
    )
    const start = site.indexOf('## What an agent cannot do')
    expect(start).toBeGreaterThan(-1)
    const listed = site
      .slice(start, site.indexOf('\n## ', start + 1))
      .split('\n')
      .filter((l) => /^\| `/.test(l))
      .flatMap((l) => [...l.split('|')[1]!.matchAll(/`([^`]+)`/g)].map((m) => m[1]!))
    expect([...listed].sort()).toEqual([...notExposed].sort())
  })

  it('AGENT-ACCESS §5 maps every registry endpoint exactly once', () => {
    const mapped = [...exposed.flatMap((r) => r.ids), ...notExposed].sort()
    expect(mapped).toEqual(endpoints.map((e) => e.id).sort())
  })

  it('no tool reaches an endpoint whose tokenScope is none', () => {
    expect(coverage({ endpoints, tools, excluded: EXCLUDED }).sessionOnly).toEqual([])
  })

  it('each tool reaches only endpoints §5.1 maps to it', () => {
    const owners = new Map(exposed.flatMap((r) => r.ids.map((id) => [id, r.tools] as const)))
    for (const tool of tools) {
      for (const id of tool.endpoints)
        expect(owners.get(id), `${tool.name} → ${id}`).toContain(tool.name)
    }
  })

  it('the registered tools are exactly the 36 of the catalog, in catalog order', () => {
    expect(CATALOG).toHaveLength(36)
    expect(registered).toEqual([...CATALOG])
  })

  it('fails when a registry endpoint is added without a mapping', () => {
    const fake = { id: 'widgets.create', tokenScope: 'draft' as const }
    const report = coverage({ endpoints: [...endpoints, fake], tools, excluded: EXCLUDED })
    expect(report.unmapped).toEqual(['widgets.create'])
  })

  it('reports a tool that reaches a session-only endpoint', () => {
    const report = coverage({
      endpoints,
      tools: [...tools, { name: 'mint_token', endpoints: ['tokens.create'] }],
      excluded: EXCLUDED,
    })
    expect(report.sessionOnly).toEqual(['tokens.create'])
  })
})
