import type { ApiToken } from '@mockbench/api-contract'
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table'
import { createContext, useContext, useMemo, useState } from 'react'
import {
  Button,
  Card,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  EmptyState,
  PanelBody,
  PanelHead,
  Spinner,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  cn,
} from '../../../components/ui'
import { isApiError } from '../../../lib/api/errors'
import { SoloShell } from '../../../shell/columns'
import { ConnectAgent } from '../tokens/ConnectAgent'
import { CreateTokenDialog } from '../tokens/CreateTokenDialog'
import {
  orderTokens,
  tokenState,
  useRevokeToken,
  useTokens,
  type TokenState,
} from '../tokens/queries'

const day = (iso: string) => iso.slice(0, 10)

const SCOPE_STYLES: Record<string, string> = {
  read: 'bg-ink-2/13 text-ink-2',
  draft: 'bg-good/13 text-good',
  deploy: 'bg-warn/13 text-warn',
}

function ScopeChip({ scope }: { scope: string }) {
  return (
    <span
      data-scope={scope}
      className={cn('mono rounded-xs px-1.25 py-px text-tiny font-semibold', SCOPE_STYLES[scope])}
    >
      {scope}
    </span>
  )
}

const RevokeContext = createContext<(token: ApiToken) => void>(() => {})

function RowAction({ token }: { token: ApiToken }) {
  const onRevoke = useContext(RevokeContext)
  const state = tokenState(token)
  if (state !== 'active') return <span className="text-small text-ink-3">{state}</span>
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Revoke ${token.name}`}
      onClick={() => onRevoke(token)}
    >
      Revoke
    </Button>
  )
}

const features = tableFeatures({})
const helper = createColumnHelper<typeof features, ApiToken>()

const columns = helper.columns([
  helper.accessor('name', { header: 'Name' }),
  helper.accessor('prefix', {
    header: 'Prefix',
    cell: (c) => <span className="mono">{c.getValue()}…</span>,
  }),
  helper.accessor('scopes', {
    header: 'Scopes',
    cell: (c) => (
      <span className="flex flex-wrap gap-1">
        {c.getValue().map((s) => (
          <ScopeChip key={s} scope={s} />
        ))}
      </span>
    ),
  }),
  helper.accessor('createdAt', {
    header: 'Created',
    cell: (c) => <span className="mono">{day(c.getValue())}</span>,
  }),
  helper.accessor('lastUsedAt', {
    header: 'Last used',
    cell: (c) => {
      const v = c.getValue()
      return v ? <span className="mono">{day(v)}</span> : <span className="text-ink-3">never</span>
    },
  }),
  helper.accessor('expiresAt', {
    header: 'Expires',
    cell: (c) => {
      const v = c.getValue()
      return v ? <span className="mono">{day(v)}</span> : <span className="text-ink-3">never</span>
    },
  }),
  helper.display({
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    cell: (c) => <RowAction token={c.row.original} />,
  }),
])

function TokensTable({ data }: { data: ApiToken[] }) {
  const table = useTable({ features, columns, data })
  return (
    <Table aria-label="API tokens">
      <THead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <Th key={header.id}>
                {header.isPlaceholder ? null : <table.FlexRender header={header} />}
              </Th>
            ))}
          </tr>
        ))}
      </THead>
      <TBody>
        {table.getRowModel().rows.map((row) => {
          const state: TokenState = tokenState(row.original)
          return (
            <Tr key={row.id} data-state={state} className={cn(state !== 'active' && 'opacity-55')}>
              {row.getAllCells().map((cell) => (
                <Td key={cell.id}>
                  <table.FlexRender cell={cell} />
                </Td>
              ))}
            </Tr>
          )
        })}
      </TBody>
    </Table>
  )
}

function ConfirmRevokeDialog({
  token,
  busy,
  onCancel,
  onConfirm,
}: {
  token: ApiToken | null
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={token !== null} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        title="Revoke token"
        description={
          token
            ? `Revoke “${token.name}” (${token.prefix}…)? Agents using it stop working at once. This cannot be undone.`
            : undefined
        }
      >
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <Button onClick={onConfirm} disabled={busy}>
            Revoke
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** /account/tokens: the caller's API tokens, and how to connect an AI agent with one. */
export function TokensScreen() {
  const tokens = useTokens()
  const revoke = useRevokeToken()
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const ordered = useMemo(() => orderTokens(tokens.data?.items ?? []), [tokens.data])
  const activeCount = ordered.filter((t) => tokenState(t) === 'active').length

  function confirmRevoke() {
    if (!revoking) return
    setFailure(null)
    revoke.mutate(revoking.id, {
      onSettled: () => setRevoking(null),
      onError: (e) => setFailure(isApiError(e) ? e.message : 'Could not revoke the token.'),
    })
  }

  let body
  if (tokens.isPending) {
    body = (
      <PanelBody className="grid place-items-center p-8">
        <Spinner label="Loading tokens" />
      </PanelBody>
    )
  } else if (tokens.isError) {
    body = (
      <EmptyState
        title="Could not load your tokens"
        description={tokens.error.message}
        action={
          <Button variant="ghost" onClick={() => void tokens.refetch()}>
            Try again
          </Button>
        }
      />
    )
  } else if (ordered.length === 0) {
    body = (
      <EmptyState
        title="No tokens yet"
        description="Create one to let an AI agent or a script work with this server as you."
      />
    )
  } else {
    body = <TokensTable data={ordered} />
  }

  return (
    <SoloShell data-screen="auth/TokensScreen">
      <Card>
        <PanelHead>
          <h3 className="m-0">API tokens</h3>
          {tokens.data ? <span className="text-small text-ink-2">{activeCount} active</span> : null}
          <Button size="sm" className="ml-auto" onClick={() => setCreating(true)}>
            New token
          </Button>
        </PanelHead>
        {failure ? (
          <p role="alert" className="m-0 border-b border-line px-3.5 py-2 text-small text-bad">
            {failure}
          </p>
        ) : null}
        <RevokeContext.Provider value={setRevoking}>{body}</RevokeContext.Provider>
      </Card>

      <Card>
        <PanelHead>
          <h3 className="m-0">Connect an AI agent</h3>
        </PanelHead>
        <PanelBody>
          <ConnectAgent />
        </PanelBody>
      </Card>

      <CreateTokenDialog open={creating} onOpenChange={setCreating} />
      <ConfirmRevokeDialog
        token={revoking}
        busy={revoke.isPending}
        onCancel={() => setRevoking(null)}
        onConfirm={confirmRevoke}
      />
    </SoloShell>
  )
}
