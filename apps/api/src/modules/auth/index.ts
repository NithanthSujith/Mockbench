// Module "auth": owns the endpoint areas below. Fill in `handlers` in your unit; the TYPE only
// admits ids of these areas, so binding another team's endpoint is a compile error.
import type { ModuleHandlers } from '../../http/types'
import { changePassword, login, logout, me, register } from './auth'
import { createToken, listTokens, revokeToken } from './tokens'

/** `tokens` (AUTH-05, ADR 0023) lives here: API tokens are a credential, like sessions. */
export const areas = ['auth', 'tokens'] as const

export const handlers: ModuleHandlers<'auth' | 'tokens'> = {
  'tokens.list': listTokens,
  'tokens.create': createToken,
  'tokens.revoke': revokeToken,
  'auth.register': register,
  'auth.login': login,
  'auth.logout': logout,
  'auth.me': me,
  'auth.changePassword': changePassword,
}
