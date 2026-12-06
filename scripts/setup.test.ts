// OPS-01: scripts/setup.sh and scripts/setup.ps1 against fixture .env files in a temp directory that
// holds the script and .env.example side by side, as a release download does. The PowerShell cases
// run the same table through pwsh (Windows PowerShell on a Windows machine without pwsh) and are
// skipped, with a message, when neither is installed.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import {
  BAD_VALUES,
  readCatalog,
  // @ts-expect-error plain .mjs library without type declarations
} from './env-catalog-lib.mjs'

vi.setConfig({ testTimeout: 120_000 })

interface Setting {
  key: string
  type: string
  default: string | null
}
const ROOT = join(import.meta.dirname, '..')
const catalog = readCatalog() as Setting[]
const KEYS = catalog.map((s) => s.key)

const works = (cmd: string, args: string[]) => {
  try {
    return spawnSync(cmd, args, { encoding: 'utf8', timeout: 30_000 }).status === 0
  } catch {
    return false
  }
}

/** Git Bash on Windows (never WSL's bash.exe, which cannot see the temp dir by that path). */
function findBash(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Git\\bin\\bash.exe',
          'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
          join(process.env.LOCALAPPDATA ?? '', 'Programs\\Git\\bin\\bash.exe'),
        ]
      : ['bash']
  return candidates.find((c) => works(c, ['-c', 'true'])) ?? null
}

function findPowerShell(): string | null {
  if (works('pwsh', ['-NoProfile', '-Command', 'exit 0'])) return 'pwsh'
  if (process.platform === 'win32' && works('powershell.exe', ['-NoProfile', '-Command', 'exit 0']))
    return 'powershell.exe'
  return null
}

const dirs: string[] = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** A release-style folder: the script and .env.example side by side, and the given .env. */
function folder(env?: string | Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-setup-'))
  dirs.push(dir)
  copyFileSync(join(ROOT, 'scripts/setup.sh'), join(dir, 'setup.sh'))
  copyFileSync(join(ROOT, 'scripts/setup.ps1'), join(dir, 'setup.ps1'))
  copyFileSync(join(ROOT, '.env.example'), join(dir, '.env.example'))
  if (env !== undefined) writeFileSync(join(dir, '.env'), env)
  return dir
}

const envOf = (dir: string) => readFileSync(join(dir, '.env'))
const envText = (dir: string) => readFileSync(join(dir, '.env'), 'utf8')

/** The KEY=VALUE lines of a .env, secrets masked when they are 64 hex characters. */
function settingsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(raw.replace(/\r$/, ''))
    if (m) out[m[1]!] = /^[0-9a-f]{64}$/.test(m[2]!) ? '<generated>' : m[2]!
  }
  return out
}

/** What setup wrote before OPS-01 for the default answers, and the two settings OPS-01 adds. */
const GOLDEN_BEFORE = {
  PORT: '8080',
  ALLOW_SIGNUP: 'true',
  SEED_DEMO: 'true',
  SESSION_SECRET: '<generated>',
  POSTGRES_PASSWORD: '<generated>',
  COOKIE_SECURE: 'false',
  LOG_LEVEL: 'info',
  LOG_RETENTION_DAYS: '7',
  LOG_RETENTION_ROWS: '1000',
}
const ADDED = { SESSION_TTL_DAYS: '30', MOCK_CACHE_MAX_MB: '256' }

const SECRET = 'distinctive-session-secret-4f1c'
const PG_SECRET = 'distinctive-pg-password-9a2e'
const FIXTURE = [
  '# my install',
  'PORT=8090',
  `SESSION_SECRET=${SECRET}`,
  `POSTGRES_PASSWORD=${PG_SECRET}`,
  'ALLOW_SIGNUP=true',
  'LOG_LEVEL=info',
  'TYPO_KEY=1',
  '',
].join('\n')

interface Run {
  status: number | null
  stdout: string
  stderr: string
}

type Runner = (
  dir: string,
  args: string[],
  opts?: { input?: string; env?: NodeJS.ProcessEnv },
) => Run

const bash = findBash()
const powershell = findPowerShell()

const runners: [string, Runner | null, (flag: string) => string][] = [
  [
    'setup.sh',
    bash
      ? (dir, args, opts) =>
          spawnSync(bash, ['setup.sh', ...args], {
            cwd: dir,
            encoding: 'utf8',
            input: opts?.input ?? '',
            env: { ...process.env, ...opts?.env },
          })
      : null,
    (flag) => `--${flag}`,
  ],
  [
    'setup.ps1',
    powershell
      ? (dir, args, opts) =>
          spawnSync(
            powershell,
            [
              '-NoProfile',
              '-NonInteractive',
              '-ExecutionPolicy',
              'Bypass',
              '-File',
              'setup.ps1',
              ...args,
            ],
            {
              cwd: dir,
              encoding: 'utf8',
              input: opts?.input ?? '',
              env: { ...process.env, ...opts?.env },
            },
          )
      : null,
    (flag) => `-${flag[0]!.toUpperCase()}${flag.slice(1)}`,
  ],
]

if (!bash) console.warn('setup.test: bash not found; the setup.sh cases are skipped')
if (!powershell) console.warn('setup.test: pwsh not installed; the setup.ps1 cases are skipped')

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

describe.each(runners)('%s', (name, run, opt) => {
  const r = run as Runner
  const d = describe.skipIf(!run)

  d('first run (unchanged behaviour)', () => {
    it('--defaults writes the same settings as before, plus the two added ones', () => {
      const dir = folder()
      expect(r(dir, [opt('defaults')]).status).toBe(0)
      const { MOCKBENCH_HOSTNAME, ...rest } = settingsOf(envText(dir))
      expect(rest).toEqual({ ...GOLDEN_BEFORE, ...ADDED })
      if (MOCKBENCH_HOSTNAME !== undefined)
        expect(MOCKBENCH_HOSTNAME).toMatch(/^[a-z0-9-]+\.local$/)
    })

    it('leaves an existing .env alone without --force, and replaces it with --force', () => {
      const dir = folder('PORT=1234\n')
      expect(r(dir, [opt('defaults')]).status).toBe(0)
      expect(envText(dir)).toBe('PORT=1234\n')
      expect(r(dir, [opt('defaults'), opt('force')]).status).toBe(0)
      expect(settingsOf(envText(dir))).toMatchObject({ ...GOLDEN_BEFORE, ...ADDED })
    })

    it.skipIf(name === 'setup.ps1')(
      'the interactive run writes the same settings as before for the same answers',
      async () => {
        // Read-Host -AsSecureString cannot read piped input, so only setup.sh is driven here.
        const dir = folder()
        const port = await freePort()
        const a = 'typed-secret-aaaaaaaaaaaa'
        const b = 'typed-secret-bbbbbbbbbbbb'
        const out = r(dir, [], {
          input: `${port}\n${a}\n${b}\nLegion-PC.local\n`,
          env: { MOCKBENCH_SETUP_INTERACTIVE: '1' },
        })
        expect(out.status, out.stderr).toBe(0)
        expect(settingsOf(envText(dir))).toEqual({
          ...GOLDEN_BEFORE,
          ...ADDED,
          PORT: String(port),
          SESSION_SECRET: a,
          POSTGRES_PASSWORD: b,
          MOCKBENCH_HOSTNAME: 'legion-pc.local',
        })
      },
    )

    it('cannot combine --set, --get or --list with --defaults or --force', () => {
      const dir = folder(FIXTURE)
      expect(r(dir, [opt('list'), opt('defaults')]).status).toBe(2)
      expect(r(dir, [opt('force'), opt('set'), 'PORT=1']).status).toBe(2)
      expect(envText(dir)).toBe(FIXTURE)
    })
  })

  d('--set', () => {
    it('appends a missing key and changes no other byte', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('set'), 'MOCKBENCH_HOSTNAME=legion-pc.local'])
      expect(out.status, out.stderr).toBe(0)
      expect(envText(dir)).toBe(`${FIXTURE}MOCKBENCH_HOSTNAME=legion-pc.local\n`)
      expect(out.stdout).toContain('docker compose up -d')
    })

    it('replaces a set or commented-out key in place, keeping CRLF and a missing final newline', () => {
      const set = folder('A=1\nMOCKBENCH_HOSTNAME=old.local\nB=2\n')
      expect(r(set, [opt('set'), 'MOCKBENCH_HOSTNAME=legion-pc.local']).status).toBe(0)
      expect(envText(set)).toBe('A=1\nMOCKBENCH_HOSTNAME=legion-pc.local\nB=2\n')

      const commented = folder('A=1\r\n# MOCKBENCH_HOSTNAME=\r\nB=2')
      expect(r(commented, [opt('set'), 'MOCKBENCH_HOSTNAME=legion-pc.local']).status).toBe(0)
      expect(envText(commented)).toBe('A=1\r\nMOCKBENCH_HOSTNAME=legion-pc.local\r\nB=2')

      expect(r(commented, [opt('set'), 'SEED_DEMO=0']).status).toBe(0)
      expect(envText(commented)).toBe(
        'A=1\r\nMOCKBENCH_HOSTNAME=legion-pc.local\r\nB=2\r\nSEED_DEMO=false\r\n',
      )
    })

    it('refuses a URL for MOCKBENCH_HOSTNAME, writes nothing and suggests the bare name', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('set'), 'MOCKBENCH_HOSTNAME=http://legion-pc.local:8090'])
      expect(out.status).toBe(2)
      expect(out.stderr).toContain('use the bare name: legion-pc.local')
      expect(envText(dir)).toBe(FIXTURE)
    })

    it('validates every key before writing any (A=good B=bad writes neither)', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('set'), 'LOG_LEVEL=debug', 'ALLOW_SIGNUP=maybe'])
      expect(out.status).toBe(2)
      expect(out.stderr).toContain('ALLOW_SIGNUP')
      expect(envOf(dir).equals(Buffer.from(FIXTURE))).toBe(true)
    })

    it('refuses a key compose does not pass through, and explains why', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('set'), 'CONTROL_RATE_LIMIT=100'])
      expect(out.status).toBe(2)
      expect(out.stderr).toMatch(/not passed through by docker compose/)
      expect(out.stderr).toContain('docs/site/environment-variables.md')
      expect(r(dir, [opt('set'), 'NOT_A_SETTING=1']).status).toBe(2)
      expect(envText(dir)).toBe(FIXTURE)
    })

    it('refuses the representative bad value of every type, and accepts every default', () => {
      for (const s of catalog) {
        const dir = folder(FIXTURE)
        const bad = BAD_VALUES[s.type.split(' ')[0] as keyof typeof BAD_VALUES]
        const out = r(dir, [opt('set'), `${s.key}=${bad}`])
        expect(out.status, `${s.key}=${bad}`).toBe(2)
        expect(envText(dir)).toBe(FIXTURE)
      }
      const dir = folder(FIXTURE)
      const all = catalog.map((s) => `${s.key}=${s.default ?? ''}`)
      const out = r(dir, [opt('set'), ...all])
      expect(out.status, out.stderr).toBe(0)
    })

    it('normalises booleans and hostnames, accepts KEY= for unset-able keys only', () => {
      const dir = folder(FIXTURE)
      expect(
        r(dir, [opt('set'), 'ALLOW_SIGNUP=FALSE', 'MOCKBENCH_HOSTNAME=Legion-PC.Local']).status,
      ).toBe(0)
      expect(settingsOf(envText(dir))).toMatchObject({
        ALLOW_SIGNUP: 'false',
        MOCKBENCH_HOSTNAME: 'legion-pc.local',
      })
      expect(r(dir, [opt('set'), 'MOCK_RATE_LIMIT=']).status).toBe(0)
      expect(r(dir, [opt('set'), 'SESSION_TTL_DAYS=']).status).toBe(2)
    })

    it('warns about SESSION_SECRET and POSTGRES_PASSWORD but writes them, never echoing them', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [
        opt('set'),
        'SESSION_SECRET=new-secret-value-1234',
        'POSTGRES_PASSWORD=new-pg-5678',
      ])
      expect(out.status).toBe(0)
      expect(out.stderr).toMatch(/signs everyone out/)
      expect(out.stderr).toMatch(/fail to connect/)
      expect(out.stdout + out.stderr).not.toContain('new-secret-value-1234')
      expect(settingsOf(envText(dir))).toMatchObject({ SESSION_SECRET: 'new-secret-value-1234' })
    })

    it('needs an existing .env (exit 1)', () => {
      const dir = folder()
      expect(r(dir, [opt('set'), 'PORT=9000']).status).toBe(1)
      expect(existsSync(join(dir, '.env'))).toBe(false)
    })

    it('names the pull-file restart when only docker-compose.pull.yml is present', () => {
      const dir = folder(FIXTURE)
      writeFileSync(join(dir, 'docker-compose.pull.yml'), '')
      expect(r(dir, [opt('set'), 'SEED_DEMO=false']).stdout).toContain(
        'docker compose -f docker-compose.pull.yml up -d',
      )
    })
  })

  d('--list and --get', () => {
    it('--list --json parses, lists every key and never contains a secret value', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('list'), opt('json')])
      expect(out.status, out.stderr).toBe(0)
      const items = JSON.parse(out.stdout) as { key: string; value: unknown; inEnv: boolean }[]
      expect(items.map((i) => i.key)).toEqual([...KEYS, 'TYPO_KEY'])
      expect(items.find((i) => i.key === 'PORT')).toMatchObject({ value: '8090', inEnv: true })
      expect(items.find((i) => i.key === 'SEED_DEMO')).toMatchObject({ value: null, inEnv: false })
      expect(out.stdout).not.toContain(SECRET)
      expect(out.stdout).not.toContain(PG_SECRET)
    })

    it('--list shows every key, marks secrets set, missing keys and unknown keys', () => {
      const dir = folder(FIXTURE)
      const out = r(dir, [opt('list')])
      expect(out.status).toBe(0)
      for (const key of KEYS) expect(out.stdout).toContain(key)
      expect(out.stdout).toMatch(/SESSION_SECRET\s+secret\s+set/)
      expect(out.stdout).toMatch(/SEED_DEMO\s+bool\s+\(not in \.env: default applies\)/)
      expect(out.stdout).toMatch(/TYPO_KEY\s+unknown - ignored by Mockbench \(typo\?\)/)
      expect(out.stdout).not.toContain(SECRET)
      expect(out.stdout).not.toContain(PG_SECRET)
    })

    it('--get prints the value or the default; refuses secrets (2) and unknown keys (1)', () => {
      const dir = folder(FIXTURE)
      expect(r(dir, [opt('get'), 'PORT']).stdout.trim()).toBe('8090')
      expect(r(dir, [opt('get'), 'SEED_DEMO']).stdout.trim()).toBe('true')
      const secret = r(dir, [opt('get'), 'SESSION_SECRET'])
      expect(secret.status).toBe(2)
      expect(secret.stdout + secret.stderr).not.toContain(SECRET)
      expect(r(dir, [opt('get'), 'NOPE']).status).toBe(1)
    })
  })
})

describe.skipIf(!bash || !powershell)('setup.sh and setup.ps1 agree', () => {
  it('on --list --json for the same .env', () => {
    const dir = folder(FIXTURE)
    const [sh, ps] = [runners[0]![1]!, runners[1]![1]!]
    const a = JSON.parse(sh(dir, ['--list', '--json']).stdout)
    const b = JSON.parse(ps(dir, ['-List', '-Json']).stdout)
    expect(b).toEqual(a)
  })
})
