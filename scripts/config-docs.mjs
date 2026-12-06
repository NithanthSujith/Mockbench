// OPS-01: regenerates the MCP resource mockbench://docs/configuration from .env.example.
//   node scripts/config-docs.mjs   (pnpm config:docs)
// The file is checked in; apps/api/src/mcp/__tests__/docs.test.ts fails when it is stale.
import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCatalog, renderConfigurationDoc } from './env-catalog-lib.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIGURATION_DOC = join(ROOT, 'apps/api/src/mcp/resources/configuration.md')

const settings = readCatalog()
const problems = settings.flatMap((s) => s.problems.map((p) => `${s.key}: ${p}`))
if (problems.length > 0) {
  console.error(`.env.example is malformed:\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
writeFileSync(CONFIGURATION_DOC, renderConfigurationDoc(settings))
console.log(`wrote ${CONFIGURATION_DOC}`)
