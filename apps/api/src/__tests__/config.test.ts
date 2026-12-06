import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  BAD_VALUES,
  COMPOSE_ONLY,
  UNSETTABLE,
  readCatalog,
  // @ts-expect-error plain .mjs library without type declarations
} from '../../../../scripts/env-catalog-lib.mjs'
import { ConfigError, SESSION_SECRET_PLACEHOLDER, loadConfig } from '../config'

const base = { DATABASE_URL: 'postgres://u:p@db:5432/x', SESSION_SECRET: 'a-real-secret' }

describe('config.ts (the only reader of the environment)', () => {
  it('applies the documented defaults', () => {
    const c = loadConfig(base)
    expect(c).toMatchObject({
      nodeEnv: 'production',
      host: '0.0.0.0', // never loopback-only
      port: 3000,
      sessionTtlDays: 30,
      cookieSecure: false,
      allowSignup: true,
      seedDemo: true,
      logLevel: 'info',
      trustProxy: 1,
      controlRateLimit: 600,
      loginRateLimit: 10,
      mockRateLimit: null,
      logRetentionDays: 7,
      logRetentionRows: 1000,
      mockCacheMaxMb: 256,
      sessionSecretIsPlaceholder: false,
      hostname: null,
    })
  })

  it('MOCKBENCH_HOSTNAME (ADR 0023): a bare hostname, lowercased; anything else fails naming it', () => {
    expect(loadConfig({ ...base, MOCKBENCH_HOSTNAME: 'Legion-PC.local' }).hostname).toBe(
      'legion-pc.local',
    )
    expect(loadConfig({ ...base, MOCKBENCH_HOSTNAME: 'mockbench' }).hostname).toBe('mockbench')
    for (const bad of [
      'http://legion-pc.local',
      'legion-pc.local:8080',
      'legion-pc.local/x',
      '-bad.local',
      'a..b',
      `${'a'.repeat(64)}.local`,
    ]) {
      expect(() => loadConfig({ ...base, MOCKBENCH_HOSTNAME: bad }), bad).toThrow(
        /MOCKBENCH_HOSTNAME/,
      )
    }
  })

  it('reads overrides, including booleans, ints, trust proxy forms and the data-plane cap', () => {
    const c = loadConfig({
      ...base,
      HOST: '127.0.0.1',
      API_PORT: '4000',
      COOKIE_SECURE: 'true',
      ALLOW_SIGNUP: 'false',
      SEED_DEMO: '0',
      TRUST_PROXY: '2',
      CONTROL_RATE_LIMIT: '3',
      MOCK_RATE_LIMIT: '600',
      LOG_LEVEL: 'debug',
    })
    expect(c).toMatchObject({
      host: '127.0.0.1',
      port: 4000,
      cookieSecure: true,
      allowSignup: false,
      seedDemo: false,
      trustProxy: 2,
      controlRateLimit: 3,
      mockRateLimit: 600,
      logLevel: 'debug',
    })
    expect(loadConfig({ ...base, TRUST_PROXY: 'true' }).trustProxy).toBe(true)
    expect(loadConfig({ ...base, TRUST_PROXY: 'false' }).trustProxy).toBe(false)
  })

  it('an empty or missing SESSION_SECRET fails and the error names the variable', () => {
    for (const env of [
      { DATABASE_URL: base.DATABASE_URL },
      { ...base, SESSION_SECRET: '' },
      { ...base, SESSION_SECRET: '   ' },
    ]) {
      expect(() => loadConfig(env)).toThrowError(ConfigError)
      expect(() => loadConfig(env)).toThrowError(/SESSION_SECRET/)
    }
  })

  it('a missing DATABASE_URL fails naming it; all problems are reported together', () => {
    try {
      loadConfig({ SESSION_SECRET: '', API_PORT: 'abc', LOG_LEVEL: 'loud' })
      throw new Error('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError)
      const names = (e as ConfigError).problems.map((p) => p.variable).sort()
      expect(names).toEqual(['API_PORT', 'DATABASE_URL', 'LOG_LEVEL', 'SESSION_SECRET'])
    }
  })

  it('rejects malformed values naming the variable', () => {
    expect(() => loadConfig({ ...base, COOKIE_SECURE: 'maybe' })).toThrowError(/COOKIE_SECURE/)
    expect(() => loadConfig({ ...base, MOCK_RATE_LIMIT: '0' })).toThrowError(/MOCK_RATE_LIMIT/)
    expect(() => loadConfig({ ...base, MOCK_RATE_LIMIT: 'lots' })).toThrowError(/MOCK_RATE_LIMIT/)
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'sometimes' })).toThrowError(/TRUST_PROXY/)
    expect(() => loadConfig({ ...base, NODE_ENV: 'staging' })).toThrowError(/NODE_ENV/)
  })

  it('flags the .env.example placeholder, and the placeholder here equals the one in .env.example', () => {
    expect(
      loadConfig({ ...base, SESSION_SECRET: SESSION_SECRET_PLACEHOLDER })
        .sessionSecretIsPlaceholder,
    ).toBe(true)
    const example = readFileSync(
      fileURLToPath(new URL('../../../../.env.example', import.meta.url)),
      'utf8',
    )
    expect(example).toContain(`SESSION_SECRET=${SESSION_SECRET_PLACEHOLDER}`)
  })

  it('every variable in .env.example is accepted by loadConfig', () => {
    const example = readFileSync(
      fileURLToPath(new URL('../../../../.env.example', import.meta.url)),
      'utf8',
    )
    const env: Record<string, string> = { DATABASE_URL: base.DATABASE_URL }
    for (const line of example.split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m) env[m[1]!] = m[2]!.replace(/\s+#.*$/, '')
    }
    expect(() => loadConfig(env)).not.toThrow()
  })

  describe('agrees with the @type lines of .env.example (OPS-01)', () => {
    interface Setting {
      key: string
      type: string
      default: string | null
    }
    const catalog = readCatalog() as Setting[]
    const read = catalog.filter((s) => !(COMPOSE_ONLY as string[]).includes(s.key))

    it('covers every type the setup scripts validate, through settings the api reads', () => {
      expect(read.length).toBeGreaterThan(8)
      // port, version and the database password reach the api only through compose.
      const types = new Set(read.map((s) => s.type))
      for (const type of ['int', 'int?', 'bool', 'enum', 'hostname', 'secret'])
        expect(types, type).toContain(type)
    })

    it.each(read.map((s) => [s.key, s] as const))(
      '%s: the default is accepted and the representative bad value of its type is rejected',
      (key, s) => {
        expect(() => loadConfig({ ...base, [key]: s.default ?? '' })).not.toThrow()
        const bad = (BAD_VALUES as Record<string, string>)[s.type]
        expect(() => loadConfig({ ...base, [key]: bad }), `${key}=${bad}`).toThrowError(
          new RegExp(key),
        )
      },
    )

    it('an empty value means unset exactly for the unset-able types', () => {
      for (const s of read.filter((x) => (UNSETTABLE as string[]).includes(x.type))) {
        expect(() => loadConfig({ ...base, [s.key]: '' }), s.key).not.toThrow()
      }
    })
  })
})
