// The server instructions and the documentation resources (MCP-02, AGENT-ACCESS §7.1–7.2). They are
// markdown files next to this module in the source tree; build.mjs copies them next to the bundle,
// so `new URL(…, import.meta.url)` finds them in both places (the same trick as db/migrations).
import { readFileSync } from 'node:fs'

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')

/** Sent as the MCP `instructions` field when a client connects. At most 350 words (tested). */
export const INSTRUCTIONS = read('./instructions.md').trim()

export interface DocResource {
  name: string
  uri: string
  title: string
  description: string
  text: string
}

export const DOC_RESOURCES: readonly DocResource[] = [
  {
    name: 'mock-schema',
    uri: 'mockbench://docs/mock-schema',
    title: 'MockSchema reference',
    description:
      'The response-body format: envelope, every node type and attribute, ref and components, limits. Read before writing a schema by hand.',
    text: read('./resources/mock-schema.md'),
  },
  {
    name: 'workflow',
    uri: 'mockbench://docs/workflow',
    title: 'Draft, publish, deploy',
    description:
      'The draft/version/deploy model, how a mock picks its case, 204 behaviour, and the project settings.',
    text: read('./resources/workflow.md'),
  },
  {
    name: 'presets',
    uri: 'mockbench://docs/presets',
    title: 'Preset rules',
    description: 'Preset rule syntax (match, value, values, pattern) with examples.',
    text: read('./resources/presets.md'),
  },
  {
    name: 'configuration',
    uri: 'mockbench://docs/configuration',
    title: 'Server configuration',
    description:
      'Every server setting (type, default, meaning) and the host command that changes it. Documentation only: no tool reads or changes settings.',
    // Generated from .env.example by `pnpm config:docs` (OPS-01); a test fails when it is stale.
    text: read('./resources/configuration.md'),
  },
]
