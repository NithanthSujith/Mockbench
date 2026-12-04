// AUTH-05: API tokens, bearer auth and scopes (ADR 0023). Every acceptance criterion of the spec has
// a case here, named after it.
import { registry } from '@mockbench/api-contract'
import type { EndpointDef } from '@mockbench/api-contract'
import { eq } from 'drizzle-orm'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { apiTokens, deployments, versions } from '../../db/schema'
import { testApp } from '../../testing'
import type { TestApp } from '../../testing'
import { resetPassword } from './reset-password'
import { MAX_ACTIVE_TOKENS, createTokenService } from './tokens'

const apps: TestApp[] = []
async function app(env: Record<string, string> = {}) {
  const t = await testApp({ env })
  apps.push(t)
  return t
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map((t) => t.drop()))
})

const ZERO = '00000000-0000-7000-8000-000000000000'
const endpoints = registry.endpoints as readonly EndpointDef[]
const pathOf = (e: EndpointDef) => `/api/v1${e.path.replace(/:[A-Za-z_]+/g, ZERO)}`
const callAs = (client: ReturnType<TestApp['bearer']>, e: EndpointDef) =>
  client[e.method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete'](pathOf(e))

/** An editor in a fresh workspace with one project; returns their session and ids. */
async function editor(t: TestApp, role: 'viewer' | 'editor' | 'owner' = 'editor') {
  const user = await t.f.createUser()
  const ws = await t.f.createWorkspace()
  await t.f.createMember({ workspaceId: ws.id, userId: user.id, role })
  const project = await t.f.createProject({ workspaceId: ws.id })
  return { user, ws, project, session: await t.session(user.id) }
}

describe('tokens.create / tokens.list / tokens.revoke', () => {
  it('returns the secret once; list never returns it or the hash; the database stores only the HMAC', async () => {
    const t = await app()
    const s = await t.session()
    const created = await t
      .as(s)
      .post('/api/v1/tokens')
      .send({ name: 'Claude Code', scopes: ['draft', 'read'], expiresInDays: 90 })
    t.assertContract('tokens.create', created)
    expect(created.status).toBe(201)
    const { token, secret } = created.body as {
      token: { id: string; prefix: string; scopes: string[]; expiresAt: string }
      secret: string
    }
    expect(secret).toMatch(/^mbk_[A-Za-z0-9_-]{43}$/)
    expect(token.prefix).toBe(secret.slice(0, 12))
    expect(token.scopes).toEqual(['read', 'draft']) // canonical order
    const days = (Date.parse(token.expiresAt) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89.9)
    expect(days).toBeLessThan(90.1)

    const list = await t.as(s).get('/api/v1/tokens')
    t.assertContract('tokens.list', list)
    expect(JSON.stringify(list.body)).not.toContain(secret)
    expect(JSON.stringify(list.body)).not.toContain('hash')
    expect(list.body.items).toHaveLength(1)

    const [row] = await t.db.select().from(apiTokens)
    expect(row!.tokenHash).not.toContain(secret)
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects scopes without read, repeated scopes, unknown scopes and other lifetimes (422)', async () => {
    const t = await app()
    const s = await t.session()
    for (const body of [
      { name: 'x', scopes: ['draft'], expiresInDays: null },
      { name: 'x', scopes: ['read', 'read'], expiresInDays: null },
      { name: 'x', scopes: ['read', 'admin'], expiresInDays: null },
      { name: 'x', scopes: ['read'], expiresInDays: 7 },
      { name: '', scopes: ['read'], expiresInDays: null },
    ]) {
      const r = await t.as(s).post('/api/v1/tokens').send(body)
      expect(r.status, JSON.stringify(body)).toBe(422)
    }
  })

  it('a user’s 21st active token gets 409 token_limit; revoking one frees a slot', async () => {
    const t = await app()
    const s = await t.session()
    const svc = createTokenService({ db: t.db, config: t.config })
    const ids: string[] = []
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) {
      ids.push(
        (await svc.issue(s.userId, { name: `t${i}`, scopes: ['read'], expiresInDays: null })).token
          .id,
      )
    }
    const over = await t
      .as(s)
      .post('/api/v1/tokens')
      .send({ name: 'x', scopes: ['read'], expiresInDays: null })
    expect(over.status).toBe(409)
    expect(over.body.error).toBe('token_limit')
    expect((await t.as(s).delete(`/api/v1/tokens/${ids[0]}`)).status).toBe(204)
    const ok = await t
      .as(s)
      .post('/api/v1/tokens')
      .send({ name: 'x', scopes: ['read'], expiresInDays: null })
    expect(ok.status).toBe(201)
  })

  it('an expired token frees its slot too', async () => {
    const t = await app()
    const s = await t.session()
    const svc = createTokenService({ db: t.db, config: t.config })
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) {
      await svc.issue(s.userId, { name: `t${i}`, scopes: ['read'], expiresInDays: null })
    }
    await t.db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(apiTokens.name, 't0'))
    const ok = await t
      .as(s)
      .post('/api/v1/tokens')
      .send({ name: 'x', scopes: ['read'], expiresInDays: null })
    expect(ok.status).toBe(201)
  })

  it('revoke is idempotent, and 404 for another user’s token', async () => {
    const t = await app()
    const a = await t.session()
    const b = await t.session()
    const tok = await t.token(a.userId)
    expect((await t.as(a).delete(`/api/v1/tokens/${tok.tokenId}`)).status).toBe(204)
    expect((await t.as(a).delete(`/api/v1/tokens/${tok.tokenId}`)).status).toBe(204)
    expect((await t.as(b).delete(`/api/v1/tokens/${tok.tokenId}`)).status).toBe(404)
    const list = await t.as(a).get('/api/v1/tokens')
    expect(list.body.items[0].revokedAt).not.toBeNull()
  })
})

describe('scopes across the whole registry', () => {
  it('a read-only token reaches every read endpoint, and is refused every draft, deploy and session-only one', async () => {
    const t = await app()
    const tok = await t.token(undefined, { scopes: ['read'] })
    const client = t.bearer(tok.secret)
    for (const e of endpoints) {
      const res = await callAs(client, e)
      if (e.tokenScope === 'read') {
        expect(res.body?.error, `${e.id} should be allowed`).not.toBe('insufficient_scope')
      } else {
        const required = e.tokenScope === 'none' ? 'session' : e.tokenScope
        expect({ id: e.id, status: res.status, body: res.body }).toMatchObject({
          id: e.id,
          status: 403,
          body: { error: 'insufficient_scope', details: [{ required }] },
        })
      }
    }
  })

  it('every session-only endpoint refuses a token holding all three scopes, with required "session"', async () => {
    const t = await app()
    const tok = await t.token(undefined, { scopes: ['read', 'draft', 'deploy'] })
    const client = t.bearer(tok.secret)
    const sessionOnly = endpoints.filter((e) => e.tokenScope === 'none')
    expect(sessionOnly.map((e) => e.id)).toContain('tokens.create')
    for (const e of sessionOnly) {
      const res = await callAs(client, e)
      expect({ id: e.id, status: res.status, required: res.body.details?.[0]?.required }).toEqual({
        id: e.id,
        status: 403,
        required: 'session',
      })
    }
  })

  it('a draft token is refused deploy.create, and a deploy-only token is refused draft writes', async () => {
    const t = await app()
    const { user, project } = await editor(t)
    const draft = await t.token(user.id, { scopes: ['read', 'draft'] })
    const dep = await t.token(user.id, { scopes: ['read', 'deploy'] })
    const v = await t.f.createVersion({ projectId: project.id })
    const deployPath = `/api/v1/projects/${project.id}/deploy`
    const r1 = await t.bearer(draft.secret).post(deployPath).send({ versionId: v.id })
    expect(r1.status).toBe(403)
    expect(r1.body.details).toEqual([{ required: 'deploy' }])
    const r2 = await t.bearer(dep.secret).post(deployPath).send({ versionId: v.id })
    expect(r2.status).toBe(200)
    const r3 = await t
      .bearer(dep.secret)
      .post(`/api/v1/projects/${project.id}/routes`)
      .send({ method: 'GET', path: '/x' })
    expect(r3.status).toBe(403)
    expect(r3.body.details).toEqual([{ required: 'draft' }])
  })

  it('a token held by a viewer with the draft scope still gets 403 forbidden (the role applies)', async () => {
    const t = await app()
    const { user, project } = await editor(t, 'viewer')
    const tok = await t.token(user.id, { scopes: ['read', 'draft'] })
    const res = await t
      .bearer(tok.secret)
      .post(`/api/v1/projects/${project.id}/routes`)
      .send({ method: 'GET', path: '/users' })
    expect(res.status).toBe(403)
    expect(res.body.error).toBe('forbidden')
  })
})

describe('bearer authentication', () => {
  it('revoked, expired, unknown and malformed tokens get 401 with WWW-Authenticate: Bearer and no cookie', async () => {
    const t = await app()
    const revoked = await t.token()
    await createTokenService({ db: t.db, config: t.config }).revoke(revoked.userId, revoked.tokenId)
    const expired = await t.token()
    await t.db
      .update(apiTokens)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(eq(apiTokens.id, expired.tokenId))
    const unknown = `mbk_${'A'.repeat(43)}`
    for (const header of [
      `Bearer ${revoked.secret}`,
      `Bearer ${expired.secret}`,
      `Bearer ${unknown}`,
      'Bearer not-a-token',
      'Basic dXNlcjpwYXNz',
      '',
    ]) {
      const res = await t.as().get('/api/v1/auth/me').set('Authorization', header)
      expect(res.status, header).toBe(401)
      expect(res.headers['www-authenticate']).toBe('Bearer')
      expect(res.headers['set-cookie']).toBeUndefined()
    }
  })

  it('a deactivated user’s tokens stop working', async () => {
    const t = await app()
    const user = await t.f.createUser({ isActive: false })
    const tok = await t.token(user.id)
    expect((await t.bearer(tok.secret).get('/api/v1/auth/me')).status).toBe(401)
  })

  it('a bearer POST needs no X-Mockbench-Client; a cookie POST still does', async () => {
    const t = await app()
    const tok = await t.token()
    const viaToken = await t.bearer(tok.secret).post('/api/v1/workspaces').send({ name: 'Agents' })
    expect(viaToken.status).toBe(201)
    const s = await t.session()
    const noHeader = await request(t.app)
      .post('/api/v1/workspaces')
      .set('Cookie', s.cookie)
      .send({ name: 'x' })
    expect(noHeader.status).toBe(403)
    expect(noHeader.body.error).toBe('csrf_rejected')
  })

  it('a request with both a token and a cookie is authenticated by the token only', async () => {
    const t = await app()
    const cookieUser = await t.session()
    const tok = await t.token()
    const res = await t.bearer(tok.secret).get('/api/v1/auth/me').set('Cookie', cookieUser.cookie)
    expect(res.status).toBe(200)
    expect(res.body.user.id).toBe(tok.userId)
    expect(res.headers['set-cookie']).toBeUndefined()
  })

  it('stamps last_used_at on use, at most once a minute', async () => {
    const t = await app()
    const tok = await t.token()
    await t.bearer(tok.secret).get('/api/v1/auth/me')
    const [first] = await t.db.select().from(apiTokens).where(eq(apiTokens.id, tok.tokenId))
    expect(first!.lastUsedAt).not.toBeNull()
    await t.bearer(tok.secret).get('/api/v1/auth/me')
    const [second] = await t.db.select().from(apiTokens).where(eq(apiTokens.id, tok.tokenId))
    expect(second!.lastUsedAt!.getTime()).toBe(first!.lastUsedAt!.getTime())
  })

  it('rate limit is per token: the limit+1th request is 429; a second token of the same user is unaffected', async () => {
    const t = await app({ CONTROL_RATE_LIMIT: '5' })
    const a = await t.token()
    const b = await t.token(a.userId)
    for (let i = 0; i < 5; i++)
      expect((await t.bearer(a.secret).get('/api/v1/auth/me')).status).toBe(200)
    const limited = await t.bearer(a.secret).get('/api/v1/auth/me')
    expect(limited.status).toBe(429)
    expect((await t.bearer(b.secret).get('/api/v1/auth/me')).status).toBe(200)
  })
})

describe('revocation by the operator password reset (AUTH-04)', () => {
  it('revokes all of the user’s tokens; another user’s survive', async () => {
    const t = await app()
    const target = await t.f.createUser({ email: 'target@x.io' })
    const other = await t.token()
    const mine = await t.token(target.id)
    await resetPassword(t.db, { email: 'target@x.io', password: 'a brand new password' })
    expect((await t.bearer(mine.secret).get('/api/v1/auth/me')).status).toBe(401)
    expect((await t.bearer(other.secret).get('/api/v1/auth/me')).status).toBe(200)
  })
})

describe('attribution: viaToken on versions and deployments', () => {
  it('publish and deploy through a token record viaToken; through a session it is null', async () => {
    const t = await app()
    const { user, project, session } = await editor(t)
    const route = await t.f.createRoute({ projectId: project.id })
    await t.f.createCase({ routeId: route.id, isDefault: true })
    const tok = await t.token(user.id, { scopes: ['read', 'draft', 'deploy'], name: 'Claude Code' })

    const published = await t
      .bearer(tok.secret)
      .post(`/api/v1/projects/${project.id}/versions`)
      .send({})
    t.assertContract('versions.publish', published)
    expect(published.body.viaToken).toEqual({ id: tok.tokenId, name: 'Claude Code' })
    const deployed = await t
      .bearer(tok.secret)
      .post(`/api/v1/projects/${project.id}/deploy`)
      .send({ versionId: published.body.id })
    t.assertContract('deploy.create', deployed)
    expect(deployed.body.viaToken).toEqual({ id: tok.tokenId, name: 'Claude Code' })

    const bySession = await t.as(session).post(`/api/v1/projects/${project.id}/versions`).send({})
    expect(bySession.body.viaToken).toBeNull()
    const list = await t.as(session).get(`/api/v1/projects/${project.id}/versions`)
    t.assertContract('versions.list', list)

    // Deleting the token nulls the references without the versions trigger refusing it.
    await t.db.delete(apiTokens).where(eq(apiTokens.id, tok.tokenId))
    const [v] = await t.db.select().from(versions).where(eq(versions.id, published.body.id))
    expect(v!.createdByTokenId).toBeNull()
    const [d] = await t.db.select().from(deployments).where(eq(deployments.id, deployed.body.id))
    expect(d!.deployedByTokenId).toBeNull()
  })
})

describe('system.instance hostname', () => {
  it('reflects MOCKBENCH_HOSTNAME (lowercased), or null', async () => {
    const t = await app({ MOCKBENCH_HOSTNAME: 'Legion-PC.local' })
    const res = await t.as().get('/api/v1/instance')
    t.assertContract('system.instance', res)
    expect(res.body.hostname).toBe('legion-pc.local')
    const u = await app()
    expect((await u.as().get('/api/v1/instance')).body.hostname).toBeNull()
  })
})
