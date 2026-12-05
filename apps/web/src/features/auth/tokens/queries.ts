import type { ApiToken, TokenScope } from '@mockbench/api-contract'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../../lib/api/client'
import { qk } from '../../../lib/query-keys'

export type TokenState = 'active' | 'revoked' | 'expired'

export function tokenState(token: ApiToken, now: number = Date.now()): TokenState {
  if (token.revokedAt) return 'revoked'
  if (token.expiresAt && Date.parse(token.expiresAt) <= now) return 'expired'
  return 'active'
}

/** Active tokens first (newest first, as listed), then revoked and expired ones. */
export function orderTokens(tokens: ApiToken[], now: number = Date.now()): ApiToken[] {
  const active = tokens.filter((t) => tokenState(t, now) === 'active')
  const inactive = tokens.filter((t) => tokenState(t, now) !== 'active')
  return [...active, ...inactive]
}

export function useTokens() {
  return useQuery({
    queryKey: qk.tokens(),
    queryFn: ({ signal }) => api.tokens.list(undefined, { signal }),
  })
}

/** `system.instance`: carries `hostname` (MOCKBENCH_HOSTNAME) for the connect panel. */
export function useInstance() {
  return useQuery({
    queryKey: qk.instance(),
    queryFn: ({ signal }) => api.system.instance(undefined, { signal }),
    staleTime: Infinity,
  })
}

export interface CreateTokenInput {
  name: string
  scopes: TokenScope[]
  expiresInDays: 30 | 90 | 365 | null
}

export function useCreateToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateTokenInput) => api.tokens.create({ body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tokens() }),
  })
}

export function useRevokeToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (tokenId: string) => api.tokens.revoke({ params: { tokenId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.tokens() }),
  })
}
