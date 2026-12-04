// Personal API tokens (AUTH-05, ADR 0023): issue, resolve, revoke, and the tokens.* handlers.
//
// Storage mirrors sessions (ADR 0003): the secret is `mbk_` + 32 random bytes (base64url), shown once
// in the tokens.create response; only an HMAC-SHA-256 of it keyed by SESSION_SECRET is stored. Rows
// are revoked (revoked_at), never deleted by the app, so versions/deployments keep their attribution.
import { randomBytes } from 'node:crypto'
import { API_TOKEN_PREFIX, TOKEN_SCOPES } from '@mockbench/api-contract'
import type { ApiToken, TokenScope } from '@mockbench/api-contract'
import { and, count, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm'
import { createTokenHasher } from '../../access/session-token'
import type { Config } from '../../config'
import type { Db } from '../../db/client'
import { apiTokens, users } from '../../db/schema'
import { authOf } from '../../http/auth'
import { HttpError } from '../../http/errors'
import type { ApiContext, AuthInfo } from '../../http/types'

/** Active (unrevoked, unexpired) tokens one user may hold. */
export const MAX_ACTIVE_TOKENS = 20
/** `last_used_at` is written at most once per this interval per token. */
export const TOKEN_TOUCH_INTERVAL_MS = 60 * 1000
/** Characters of the secret kept in clear as `prefix`, for recognising a token in the UI. */
const PREFIX_LENGTH = API_TOKEN_PREFIX.length + 8
const DAY_MS = 24 * 60 * 60 * 1000

/** `mbk_` + 43 base64url characters (32 bytes). Anything else is rejected before hashing. */
const SECRET_PATTERN = new RegExp(`^${API_TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`)

type TokenRow = typeof apiTokens.$inferSelect

export interface TokenServiceDeps {
  db: Db
  config: Pick<Config, 'sessionSecret'>
  now?: () => Date
}

export interface IssueTokenInput {
  name: string
  scopes: readonly TokenScope[]
  expiresInDays: number | null
}

export function toApiToken(row: TokenRow): ApiToken {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    // Stored in the canonical order so the response does not depend on how the request listed them.
    scopes: TOKEN_SCOPES.filter((s) => row.scopes.includes(s)),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

export function createTokenService(deps: TokenServiceDeps) {
  const { db } = deps
  const now = deps.now ?? (() => new Date())
  const hash = createTokenHasher(deps.config.sessionSecret)

  const active = (t: Date) =>
    and(isNull(apiTokens.revokedAt), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, t)))

  return {
    hash,

    /**
     * Creates a token for `userId`. The per-user limit is checked under a row lock on the user, so
     * two concurrent creates cannot both take the twentieth slot.
     */
    async issue(
      userId: string,
      input: IssueTokenInput,
    ): Promise<{ token: ApiToken; secret: string }> {
      // A random bearer value, not a user-chosen password: 256 bits of entropy, so a keyed
      // SHA-256 (HMAC) is the right digest, exactly as for session tokens (ADR 0003).
      const raw = `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
      const t = now()
      const scopes = TOKEN_SCOPES.filter((s) => input.scopes.includes(s))
      const row = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM ${users} WHERE ${users.id} = ${userId} FOR UPDATE`)
        const [{ n } = { n: 0 }] = await tx
          .select({ n: count() })
          .from(apiTokens)
          .where(and(eq(apiTokens.userId, userId), active(t)))
        if (n >= MAX_ACTIVE_TOKENS) {
          throw new HttpError(
            409,
            'token_limit',
            `You already have ${MAX_ACTIVE_TOKENS} active API tokens. Revoke one first.`,
          )
        }
        const [inserted] = await tx
          .insert(apiTokens)
          .values({
            userId,
            name: input.name,
            prefix: raw.slice(0, PREFIX_LENGTH),
            tokenHash: hash(raw),
            scopes,
            expiresAt:
              input.expiresInDays === null
                ? null
                : new Date(t.getTime() + input.expiresInDays * DAY_MS),
            createdAt: t,
          })
          .returning()
        return inserted!
      })
      return { token: toApiToken(row), secret: raw }
    },

    /**
     * The caller behind a bearer secret, or null when it is malformed, unknown, revoked, expired, or
     * its user is deactivated. Stamps `last_used_at` at most once a minute (guarded UPDATE).
     */
    async resolve(raw: string): Promise<AuthInfo | null> {
      if (!SECRET_PATTERN.test(raw)) return null
      const t = now()
      const [row] = await db
        .select({
          id: apiTokens.id,
          userId: apiTokens.userId,
          scopes: apiTokens.scopes,
          lastUsedAt: apiTokens.lastUsedAt,
        })
        .from(apiTokens)
        .innerJoin(users, eq(users.id, apiTokens.userId))
        .where(and(eq(apiTokens.tokenHash, hash(raw)), active(t), eq(users.isActive, true)))
        .limit(1)
      if (!row) return null
      if (!row.lastUsedAt || t.getTime() - row.lastUsedAt.getTime() >= TOKEN_TOUCH_INTERVAL_MS) {
        await db
          .update(apiTokens)
          .set({ lastUsedAt: t })
          .where(
            and(
              eq(apiTokens.id, row.id),
              or(
                isNull(apiTokens.lastUsedAt),
                lte(apiTokens.lastUsedAt, new Date(t.getTime() - TOKEN_TOUCH_INTERVAL_MS)),
              ),
            ),
          )
      }
      return {
        userId: row.userId,
        sessionId: null,
        tokenId: row.id,
        scopes: TOKEN_SCOPES.filter((s) => row.scopes.includes(s)),
      }
    },

    async list(userId: string): Promise<ApiToken[]> {
      const rows = await db
        .select()
        .from(apiTokens)
        .where(eq(apiTokens.userId, userId))
        .orderBy(desc(apiTokens.createdAt), desc(apiTokens.id))
      return rows.map(toApiToken)
    },

    /** Revokes one of `userId`'s tokens. False when no such token belongs to them. Idempotent. */
    async revoke(userId: string, tokenId: string): Promise<boolean> {
      const [row] = await db
        .select({ id: apiTokens.id, revokedAt: apiTokens.revokedAt })
        .from(apiTokens)
        .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
      if (!row) return false
      if (!row.revokedAt) {
        await db
          .update(apiTokens)
          .set({ revokedAt: now() })
          .where(and(eq(apiTokens.id, tokenId), isNull(apiTokens.revokedAt)))
      }
      return true
    },
  }
}

export type TokenService = ReturnType<typeof createTokenService>

/** Revokes every live token of a user (AUTH-04 password reset). Runs on the caller's transaction. */
export async function revokeAllTokens(db: Pick<Db, 'update'>, userId: string, at: Date) {
  await db
    .update(apiTokens)
    .set({ revokedAt: at })
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
}

// ---------- handlers (tokenScope: none, so only a cookie session reaches them) ----------

function tokens(ctx: ApiContext) {
  return createTokenService({ db: ctx.db, config: ctx.config })
}

export async function listTokens(ctx: ApiContext) {
  const { userId } = authOf(ctx)
  return { status: 200 as const, body: { items: await tokens(ctx).list(userId), nextCursor: null } }
}

export async function createToken(ctx: ApiContext, input: { body: IssueTokenInput }) {
  const { userId } = authOf(ctx)
  const issued = await tokens(ctx).issue(userId, input.body)
  ctx.log.info({ tokenId: issued.token.id, scopes: issued.token.scopes }, 'api token created')
  return { status: 201 as const, body: issued }
}

export async function revokeToken(ctx: ApiContext, input: { params: { tokenId: string } }) {
  const { userId } = authOf(ctx)
  if (!(await tokens(ctx).revoke(userId, input.params.tokenId))) {
    throw new HttpError(404, 'not_found', 'No such API token.')
  }
  ctx.log.info({ tokenId: input.params.tokenId }, 'api token revoked')
  return { status: 204 as const }
}
