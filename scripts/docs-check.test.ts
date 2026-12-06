import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ROOT,
  agentsCommandProblems,
  brokenLinks,
  catalogProblems,
  composeVars,
  configVars,
  notPassedThroughDrift,
  docFiles,
  envExampleVars,
  externalAssets,
  undocumentedVars,
  // @ts-expect-error plain .mjs library without type declarations
} from './docs-check-lib.mjs'
import { ProjectExport, parseRoutePath } from '../packages/api-contract/src/index'
import { validateSchema } from '../packages/schema-core/src/index'

describe('docs: environment variables', () => {
  it('finds the variables it is supposed to check', () => {
    expect(envExampleVars()).toContain('SESSION_SECRET')
    expect(configVars()).toContain('CONTROL_RATE_LIMIT')
  })

  it('documents every variable in .env.example and in config.ts', () => {
    expect(undocumentedVars()).toEqual([])
  })
})

describe('docs: the .env.example settings catalog (OPS-01)', () => {
  it('gives every variable an @type line and a one-to-three-line description', () => {
    expect(envExampleVars().length).toBeGreaterThan(10)
    expect(catalogProblems()).toEqual([])
  })

  it('lists every variable the compose files read from .env', () => {
    expect(composeVars()).toContain('MOCKBENCH_HOSTNAME')
    expect(composeVars().filter((v: string) => !envExampleVars().includes(v))).toEqual([])
  })

  it('the setup scripts refuse exactly the config.ts variables compose does not pass through', () => {
    expect(notPassedThroughDrift()).toEqual([])
  })

  it('points its reference line at the user doc, not a build spec', () => {
    const header = readFileSync(`${ROOT}/.env.example`, 'utf8').split('\n# @type')[0]
    expect(header).toContain('docs/site/environment-variables.md')
    expect(header).toMatch(/--list.*--get.*--set/)
    expect(header).not.toContain('docs/specs')
  })
})

describe('AGENTS.md (OPS-01)', () => {
  const text = readFileSync(`${ROOT}/AGENTS.md`, 'utf8')

  it('exists, is at most 150 lines, and is linked from CLAUDE.md and the README', () => {
    expect(text.split('\n').length).toBeLessThanOrEqual(150)
    expect(readFileSync(`${ROOT}/CLAUDE.md`, 'utf8').split('\n').slice(0, 5).join('\n')).toContain(
      'AGENTS.md',
    )
    expect(readFileSync(`${ROOT}/README.md`, 'utf8')).toContain('](AGENTS.md)')
  })

  it('every command it shows resolves: setup options, scripts, compose files and services', () => {
    expect(agentsCommandProblems()).toEqual([])
  })

  it('…and the check catches an option, file or service that does not exist', () => {
    expect(text).toContain('setup.sh --list')
    expect(
      agentsCommandProblems(
        '`bash scripts/setup.sh --restart`, `scripts\\setup.ps1 -Restart`, `docker compose logs worker`, `bash scripts/nope.sh`',
      ),
    ).toEqual([
      'setup.sh --restart',
      'setup.ps1 -Restart',
      'no compose service worker',
      'missing file scripts/nope.sh',
    ])
  })
})

describe('docs: links and offline use', () => {
  it('has docs to check', () => {
    expect(docFiles().length).toBeGreaterThan(5)
  })

  it('every relative link resolves', () => {
    expect(brokenLinks()).toEqual([])
  })

  it('loads no external assets', () => {
    expect(externalAssets()).toEqual([])
  })

  it('states the threat model in bold in the README and in the docs', () => {
    const phrase = /\*\*[^*]*no authentication[^*]*\*\*/i
    expect(readFileSync(`${ROOT}/README.md`, 'utf8')).toMatch(phrase)
    expect(readFileSync(`${ROOT}/docs/site/index.md`, 'utf8')).toMatch(phrase)
    expect(readFileSync(`${ROOT}/docs/site/getting-started.md`, 'utf8')).toMatch(phrase)
  })
})

describe('examples', () => {
  const dir = `${ROOT}/examples`
  const files = readdirSync(dir).filter((f) => f.endsWith('.mockbench.json'))

  it('ships at least three exported projects and sample payloads', () => {
    expect(files.length).toBeGreaterThanOrEqual(3)
    expect(readdirSync(`${dir}/payloads`).length).toBeGreaterThanOrEqual(1)
  })

  describe.each(files)('%s', (file) => {
    const doc = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'))

    it('is a valid ProjectExport', () => {
      const parsed = ProjectExport.safeParse(doc)
      expect(parsed.success ? [] : parsed.error.issues).toEqual([])
    })

    it('is named after its slug', () => {
      expect(file).toBe(`${doc.project.slug}.mockbench.json`)
    })

    it('has valid route paths, one default case per route, and unique methods and paths', () => {
      const seen = new Set<string>()
      for (const route of doc.routes) {
        expect(parseRoutePath(route.path).ok, route.path).toBe(true)
        const key = `${route.method} ${route.path}`
        expect(seen.has(key), `duplicate ${key}`).toBe(false)
        seen.add(key)
        expect(route.cases.filter((c: { isDefault: boolean }) => c.isDefault)).toHaveLength(1)
      }
    })

    it('has valid MockSchemas, resolving refs against the project components', () => {
      for (const route of doc.routes) {
        for (const c of route.cases) {
          const result = validateSchema(c.schema, { components: doc.project.components })
          expect(
            result.ok ? [] : result.issues,
            `${route.method} ${route.path} / ${c.name}`,
          ).toEqual([])
        }
      }
    })
  })
})
