// MCP-02 freshness guards (AGENT-ACCESS §7.2): the docs resources cannot silently fall behind the code
// they describe. Each check is a pure function, so a test can also feed it a mutated subject and
// prove it fails.
import { ProjectSettings } from '@mockbench/api-contract'
import { NODE_TYPES, PresetRuleSchema, PresetRulesSchema } from '@mockbench/schema-core'
import { describe, expect, it } from 'vitest'
import {
  accepts,
  readCatalog,
  renderConfigurationDoc,
  // @ts-expect-error plain .mjs library without type declarations
} from '../../../../../scripts/env-catalog-lib.mjs'
import { DOC_RESOURCES, INSTRUCTIONS } from '../docs'

const doc = (name: string) => DOC_RESOURCES.find((d) => d.name === name)!.text

/** Names that do not appear in the doc as inline code (`name`). */
function missingCode(text: string, names: readonly string[]): string[] {
  return names.filter((n) => !text.includes(`\`${n}\``))
}

/** Fenced ```json examples whose rules fail the schema-core preset validator. */
function invalidPresetExamples(text: string): { index: number; issues: string[] }[] {
  const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!)
  if (blocks.length === 0) return [{ index: -1, issues: ['no ```json examples'] }]
  return blocks.flatMap((block, index) => {
    let value: unknown
    try {
      value = JSON.parse(block)
    } catch (e) {
      return [{ index, issues: [`not JSON: ${(e as Error).message}`] }]
    }
    const result = Array.isArray(value)
      ? PresetRulesSchema.safeParse(value)
      : value !== null && typeof value === 'object' && 'rules' in value
        ? PresetRulesSchema.safeParse((value as { rules: unknown }).rules)
        : PresetRuleSchema.safeParse(value)
    return result.success
      ? []
      : [{ index, issues: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }]
  })
}

const settingsKeys = Object.keys(ProjectSettings.shape)

describe('docs resources stay fresh', () => {
  it('every node type exported by schema-core appears in mock-schema.md', () => {
    expect(missingCode(doc('mock-schema'), NODE_TYPES)).toEqual([])
  })

  it('…and the check fails when schema-core gains a node type', () => {
    expect(missingCode(doc('mock-schema'), [...NODE_TYPES, 'money'])).toEqual(['money'])
  })

  it('every ProjectSettings key appears in workflow.md', () => {
    expect(settingsKeys.length).toBeGreaterThan(0)
    expect(missingCode(doc('workflow'), settingsKeys)).toEqual([])
  })

  it('…and the check fails when ProjectSettings gains a key', () => {
    expect(missingCode(doc('workflow'), [...settingsKeys, 'rateLimit'])).toEqual(['rateLimit'])
  })

  it('every fenced JSON example in presets.md passes the schema-core preset validator', () => {
    expect(invalidPresetExamples(doc('presets'))).toEqual([])
  })

  it('configuration.md is exactly what `pnpm config:docs` generates from .env.example', () => {
    expect(doc('configuration')).toBe(renderConfigurationDoc(readCatalog()))
  })

  it('configuration.md lists every .env.example key with its type and default', () => {
    const settings = readCatalog() as {
      key: string
      type: string
      default: string | null
    }[]
    expect(settings.length).toBeGreaterThan(10)
    for (const s of settings) {
      const row = doc('configuration')
        .split('\n')
        .find((l) => l.startsWith(`| \`${s.key}\` |`))
      expect(row, s.key).toBeDefined()
      const def =
        s.default === null ? 'unset' : s.type === 'secret' ? 'generated' : `\`${s.default}\``
      expect(row, s.key).toContain(def)
      expect(row, s.key).toContain(accepts(s))
    }
  })

  it('…and the check fails when an example stops validating', () => {
    const broken = doc('presets').replace('"value": "INR"', '"value": "INR", "pattern": "x"')
    expect(broken).not.toBe(doc('presets'))
    expect(invalidPresetExamples(broken)).toEqual([
      expect.objectContaining({ index: expect.any(Number) as number }),
    ])
  })
})

describe('server instructions (AGENT-ACCESS §7.1)', () => {
  it('are at most 350 words', () => {
    expect(INSTRUCTIONS.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(350)
  })

  it('cover every bullet of §7.1', () => {
    // The model; start; prefer example and the schema doc; verify; never deploy unasked; on a 422.
    for (const needle of [
      'publish_version',
      'deploy_version',
      'whoami',
      'get_project_overview',
      '`example`',
      'mockbench://docs/mock-schema',
      'preview_case',
      'call_mock',
      'Never deploy without the user',
      'diff_versions',
      '`422`',
      '`details`',
      'setup.sh --set',
      'mockbench://docs/configuration',
    ]) {
      expect(INSTRUCTIONS, needle).toContain(needle)
    }
  })
})
