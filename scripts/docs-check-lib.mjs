// REL-01 documentation checks, shared by scripts/docs-check.test.ts (which `pnpm test` and CI run).
//   - every variable the api reads or .env.example lists is in the docs env table
//   - every relative link in README.md and docs/site/** resolves to a file
//   - nothing in README.md or docs/site/** pulls an external asset (script, stylesheet, image, font)
//   - OPS-01: .env.example is a well-formed catalog of everything compose reads from .env, and the
//     commands AGENTS.md shows exist
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NOT_PASSED_THROUGH, readCatalog } from './env-catalog-lib.mjs'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const ENV_DOC = 'docs/site/environment-variables.md'

const read = (p) => readFileSync(join(ROOT, p), 'utf8')

/** Variables named in .env.example, commented-out ones included. */
export function envExampleVars() {
  return readCatalog()
    .map((s) => s.key)
    .sort()
}

/** Format problems of the .env.example catalog: a missing @type, description or bad default form. */
export function catalogProblems() {
  return readCatalog().flatMap((s) => s.problems.map((p) => `${s.key}: ${p}`))
}

/** Variables the compose files read from .env (`${NAME...}` interpolations). */
export function composeVars() {
  const names = new Set()
  for (const file of ['docker-compose.yml', 'docker-compose.pull.yml']) {
    for (const m of read(file).matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)) names.add(m[1])
  }
  return [...names].sort()
}

/** config.ts variables .env cannot set: exactly the setup scripts' refusal list. */
export function notPassedThroughDrift() {
  const example = envExampleVars()
  const expected = configVars().filter((v) => !example.includes(v))
  const problems = []
  if (expected.join() !== [...NOT_PASSED_THROUGH].sort().join())
    problems.push(`env-catalog-lib NOT_PASSED_THROUGH should be ${expected.join(' ')}`)
  for (const script of ['scripts/setup.sh', 'scripts/setup.ps1']) {
    const text = read(script)
    for (const v of expected) if (!text.includes(v)) problems.push(`${script} does not refuse ${v}`)
  }
  return problems
}

/** The setup options each script handles: `--name` cases in setup.sh, `$Name` params in setup.ps1. */
function setupOptions() {
  const sh = new Set(
    [...read('scripts/setup.sh').matchAll(/^\s+(--[a-z]+)[ |)]/gm)].map((m) => m[1]),
  )
  const param = /param\(([\s\S]*?)\n\)/.exec(read('scripts/setup.ps1'))?.[1] ?? ''
  const ps = new Set([...param.matchAll(/\$([A-Za-z]+)/g)].map((m) => `-${m[1].toLowerCase()}`))
  return { sh, ps }
}

/**
 * Commands AGENTS.md shows that do not resolve: a setup option the script does not handle, a
 * script or compose file that does not exist, or a `docker compose logs` service that is not there.
 */
export function agentsCommandProblems(text = read('AGENTS.md')) {
  const code = [
    ...[...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1]),
    ...[...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]),
  ]
  const { sh, ps } = setupOptions()
  const compose = read('docker-compose.yml')
  const problems = []
  for (const block of code) {
    for (const m of block.matchAll(/setup\.sh((?:\s+(?:--[a-z]+|[A-Z_]+(?:=\S*)?))+)/g))
      for (const flag of m[1].match(/--[a-z]+/g) ?? [])
        if (!sh.has(flag)) problems.push(`setup.sh ${flag}`)
    for (const m of block.matchAll(/setup\.ps1((?:\s+(?:-[A-Za-z]+|[A-Z_]+(?:=\S*)?))+)/g))
      for (const flag of m[1].match(/(?<=\s)-[A-Za-z]+/g) ?? [])
        if (!ps.has(flag.toLowerCase())) problems.push(`setup.ps1 ${flag}`)
    for (const m of block.matchAll(/(?:^|[\s(])((?:scripts[\\/])?[\w.-]+\.(?:sh|ps1|yml))\b/g)) {
      const name = m[1].replace(/\\/g, '/')
      if (![name, `scripts/${name}`].some((c) => existsSync(join(ROOT, c))))
        problems.push(`missing file ${name}`)
    }
    for (const m of block.matchAll(/docker compose(?: -f \S+)? logs(?: -f)? ([a-z]+)/g))
      if (!new RegExp(`^  ${m[1]}:`, 'm').test(compose)) problems.push(`no compose service ${m[1]}`)
  }
  return [...new Set(problems)]
}

/** Variables the api reads, taken from the helper calls in apps/api/src/config.ts. */
export function configVars() {
  const names = new Set()
  const src = read('apps/api/src/config.ts')
  for (const m of src.matchAll(/\b(?:raw|str|int|bool)\(\s*'([A-Z][A-Z0-9_]+)'/g)) names.add(m[1])
  return [...names].sort()
}

/** Variables documented in a table row of the env doc: a row starting with `| \`NAME\``. */
export function documentedVars() {
  const names = new Set()
  for (const line of read(ENV_DOC).split('\n')) {
    const m = /^\|\s*`([A-Z][A-Z0-9_]+)`/.exec(line)
    if (m) names.add(m[1])
  }
  return names
}

export function undocumentedVars() {
  const documented = documentedVars()
  return [...new Set([...envExampleVars(), ...configVars()])]
    .filter((v) => !documented.has(v))
    .sort()
}

export function docFiles() {
  const out = ['README.md', 'AGENTS.md', 'examples/README.md']
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const rel = `${dir}/${name}`
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel)
      else if (name.endsWith('.md')) out.push(rel)
    }
  }
  walk('docs/site')
  return out.filter((f) => existsSync(join(ROOT, f)))
}

const stripCode = (text) => text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')

/** Relative links (not http, mailto or pure anchors) that do not resolve to a file or directory. */
export function brokenLinks() {
  const broken = []
  for (const file of docFiles()) {
    const text = stripCode(read(file))
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1]
      if (/^(https?:|mailto:|#)/.test(target)) continue
      const path = target.split('#')[0]
      if (!path) continue
      if (!existsSync(resolve(ROOT, dirname(file), path))) broken.push(`${file}: ${target}`)
    }
  }
  return broken
}

/** External assets: images, scripts, stylesheets and fonts loaded from a URL, in any of the docs. */
export function externalAssets() {
  const found = []
  for (const file of docFiles()) {
    const text = stripCode(read(file))
    for (const m of text.matchAll(/!\[[^\]]*\]\((https?:[^)\s]+)\)/g))
      found.push(`${file}: image ${m[1]}`)
    for (const m of text.matchAll(/<(script|link|img|iframe|source|video|audio)\b[^>]*>/gi)) {
      if (/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(m[0])) found.push(`${file}: ${m[0]}`)
    }
  }
  return found
}
