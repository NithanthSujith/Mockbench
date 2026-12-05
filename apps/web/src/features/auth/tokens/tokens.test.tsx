import { exampleApiToken, exampleAuthState, type ApiToken } from '@mockbench/api-contract'
import { createMemoryHistory } from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../../app/App'
import { createAppRouter } from '../../../app/router'
import { createQueryClient } from '../../../lib/query-client'
import { DEPLOY_HELP, SECRET_WARNING, TOKEN_LIMIT } from './CreateTokenDialog'

const tid = (n: number) => `00000000-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`
const SECRET = 'mbk_ab12cd34secretsecretsecretsecretsecret'
const FUTURE = '2099-01-01T00:00:00.000Z'
const PAST = '2020-01-01T00:00:00.000Z'

const token = (n: number, over: Partial<ApiToken> = {}): ApiToken => ({
  ...exampleApiToken,
  id: tid(n),
  name: `Token ${n}`,
  prefix: `mbk_0000000${n}`,
  scopes: ['read', 'draft'],
  expiresAt: FUTURE,
  lastUsedAt: null,
  revokedAt: null,
  ...over,
})

let tokens: ApiToken[] = []
let hostname: string | null = null
let created: unknown[] = []
let listCalls = 0
let createError: { status: number; code: string } | null = null

const server = setupServer(
  http.get('/api/v1/auth/me', () => HttpResponse.json(exampleAuthState)),
  http.get('/api/v1/instance', () =>
    HttpResponse.json({
      name: 'Mockbench',
      version: '0',
      allowSignup: false,
      setupRequired: false,
      hostname,
    }),
  ),
  http.get('/api/v1/tokens', () => {
    listCalls++
    return HttpResponse.json({ items: tokens, nextCursor: null })
  }),
  http.post('/api/v1/tokens', async ({ request }) => {
    const body = (await request.json()) as {
      name: string
      scopes: ApiToken['scopes']
      expiresInDays: number | null
    }
    created.push(body)
    if (createError)
      return HttpResponse.json(
        { error: createError.code, message: 'x', details: [] },
        { status: createError.status },
      )
    const t = token(9, { name: body.name, prefix: SECRET.slice(0, 12), scopes: body.scopes })
    tokens = [t, ...tokens]
    return HttpResponse.json({ token: t, secret: SECRET }, { status: 201 })
  }),
  http.delete('/api/v1/tokens/:id', ({ params }) => {
    tokens = tokens.map((t) =>
      t.id === params.id ? { ...t, revokedAt: '2026-12-05T10:00:00.000Z' } : t,
    )
    return new HttpResponse(null, { status: 204 })
  }),
  http.get('/api/v1/projects', () => HttpResponse.json({ items: [], nextCursor: null })),
)

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
  const intercepted = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    intercepted(typeof input === 'string' ? new URL(input, window.location.origin) : input, init),
  )
})
afterEach(() => server.resetHandlers())
afterAll(() => {
  server.close()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  window.scrollTo = vi.fn()
  tokens = [
    token(1, { lastUsedAt: '2026-12-01T09:00:00.000Z' }),
    token(2, { revokedAt: '2026-11-01T00:00:00.000Z' }),
    token(3, { expiresAt: PAST }),
    token(4, { expiresAt: null, scopes: ['read', 'draft', 'deploy'] }),
  ]
  hostname = null
  created = []
  listCalls = 0
  createError = null
})

function mount(path = '/account/tokens') {
  const queryClient = createQueryClient()
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(<App queryClient={queryClient} router={router} />)
  return router
}

const table = () => screen.findByRole('table', { name: 'API tokens' })
const rowNames = (t: HTMLElement) =>
  within(t)
    .getAllByRole('row')
    .slice(1)
    .map((r) => [within(r).getAllByRole('cell')[0]!.textContent, r.getAttribute('data-state')])

async function openCreate() {
  const user = userEvent.setup()
  await table()
  await user.click(screen.getByRole('button', { name: 'New token' }))
  const dialog = await screen.findByRole('dialog', { name: 'New API token' })
  return { user, dialog }
}

describe('TokensScreen table', () => {
  it('lists active tokens first, then revoked and expired ones dimmed', async () => {
    mount()
    const t = await table()
    expect(rowNames(t)).toEqual([
      ['Token 1', 'active'],
      ['Token 4', 'active'],
      ['Token 2', 'revoked'],
      ['Token 3', 'expired'],
    ])
    const revokedRow = within(t).getByText('Token 2').closest('tr')!
    expect(revokedRow.className).toMatch(/opacity-/)
    expect(within(revokedRow).queryByRole('button')).toBeNull()
  })

  it('shows the prefix in mono, scopes as chips, "never" for unused and non-expiring', async () => {
    mount()
    const t = await table()
    expect(within(t).getByText('mbk_00000001…')).toHaveClass('mono')
    const row4 = within(t).getByText('Token 4').closest('tr')!
    expect(row4.querySelectorAll('[data-scope]')).toHaveLength(3)
    expect(within(row4).getAllByText('never')).toHaveLength(2) // last used + expires
    const row1 = within(t).getByText('Token 1').closest('tr')!
    expect(within(row1).getByText('2026-12-01')).toHaveClass('mono')
  })

  it('is reachable from the account menu', async () => {
    const user = userEvent.setup()
    const router = mount('/w/alps')
    await user.click(await screen.findByRole('button', { name: 'Account' }))
    await user.click(await screen.findByRole('menuitem', { name: 'API tokens' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/tokens'))
    expect(await table()).toBeInTheDocument()
  })
})

describe('CreateTokenDialog', () => {
  it('read is ticked and locked, draft ticked, deploy unticked with its warning', async () => {
    mount()
    const { dialog } = await openCreate()
    const read = within(dialog).getByRole('checkbox', { name: /^read/ })
    const draft = within(dialog).getByRole('checkbox', { name: /^draft/ })
    const deploy = within(dialog).getByRole('checkbox', { name: /^deploy/ })
    expect(read).toBeChecked()
    expect(read).toBeDisabled()
    expect(draft).toBeChecked()
    expect(deploy).not.toBeChecked()
    expect(within(dialog).getByText(DEPLOY_HELP)).toBeInTheDocument()
    expect(within(dialog).getByRole('combobox', { name: 'Expires after' })).toHaveTextContent(
      '90 days',
    )
  })

  it('creates with the ticked scopes, reveals the secret once, then only the prefix remains', async () => {
    mount()
    const { user, dialog } = await openCreate()
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), '  Claude Code ')
    await user.click(within(dialog).getByRole('checkbox', { name: /^deploy/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Create token' }))

    const reveal = await screen.findByRole('dialog', { name: 'Token created' })
    expect(created).toEqual([
      { name: 'Claude Code', scopes: ['read', 'draft', 'deploy'], expiresInDays: 90 },
    ])
    const secret = within(reveal).getByLabelText('Token secret')
    expect(secret).toHaveTextContent(SECRET)
    expect(secret).toHaveClass('mono')
    expect(within(reveal).getByText(new RegExp(SECRET_WARNING))).toBeInTheDocument()
    // The connect panel in the reveal is pre-filled with the secret.
    expect(within(reveal).getByLabelText('Claude Code command')).toHaveTextContent(
      `Authorization: Bearer ${SECRET}`,
    )

    await user.click(within(reveal).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const t = await table()
    await within(t).findByText('Claude Code')
    expect(document.body.textContent).not.toContain(SECRET)
    expect(within(t).getByText(`${SECRET.slice(0, 12)}…`)).toBeInTheDocument()

    // Reopening the dialog starts a fresh form, never the old secret.
    await user.click(screen.getByRole('button', { name: 'New token' }))
    expect(await screen.findByRole('dialog', { name: 'New API token' })).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(SECRET)
  })

  it('sends only read and draft by default, and "never" as a null expiry', async () => {
    mount()
    const { user, dialog } = await openCreate()
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'ci')
    await user.click(within(dialog).getByRole('combobox', { name: 'Expires after' }))
    await user.click(await screen.findByRole('option', { name: 'Never' }))
    await user.click(within(dialog).getByRole('button', { name: 'Create token' }))
    await screen.findByRole('dialog', { name: 'Token created' })
    expect(created).toEqual([{ name: 'ci', scopes: ['read', 'draft'], expiresInDays: null }])
  })

  it('needs a name, and explains token_limit', async () => {
    createError = { status: 409, code: 'token_limit' }
    mount()
    const { user, dialog } = await openCreate()
    const submit = within(dialog).getByRole('button', { name: 'Create token' })
    expect(submit).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'one more')
    await user.click(submit)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(TOKEN_LIMIT)
  })
})

describe('Revoke', () => {
  it('asks for confirmation, then the row moves to the revoked group without a reload', async () => {
    const user = userEvent.setup()
    mount()
    const t = await table()
    const before = listCalls
    await user.click(within(t).getByRole('button', { name: 'Revoke Token 1' }))
    const confirm = await screen.findByRole('dialog', { name: 'Revoke token' })
    expect(confirm).toHaveTextContent('Token 1')
    expect(tokens.find((x) => x.id === tid(1))?.revokedAt).toBeNull()
    await user.click(within(confirm).getByRole('button', { name: 'Revoke' }))

    await waitFor(() =>
      expect(rowNames(t)).toEqual([
        ['Token 4', 'active'],
        ['Token 1', 'revoked'],
        ['Token 2', 'revoked'],
        ['Token 3', 'expired'],
      ]),
    )
    expect(listCalls).toBeGreaterThan(before) // query invalidation, same screen
  })

  it('Cancel leaves the token alone', async () => {
    const user = userEvent.setup()
    mount()
    const t = await table()
    await user.click(within(t).getByRole('button', { name: 'Revoke Token 4' }))
    const confirm = await screen.findByRole('dialog', { name: 'Revoke token' })
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(tokens.every((x) => x.id !== tid(4) || x.revokedAt === null)).toBe(true)
  })
})

describe('Connect an AI agent panel', () => {
  // The panel on the screen (not in a dialog), once system.instance has answered.
  const panel = async () =>
    within(
      await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[data-slot="connect-agent"]')
        if (!el) throw new Error('connect panel not rendered yet')
        return el
      }),
    )

  it('with a stable hostname: the stable name first, this address second', async () => {
    hostname = 'legion-pc.local'
    mount()
    const p = await panel()
    const radios = await p.findAllByRole('radio')
    const port = window.location.port ? `:${window.location.port}` : ''
    expect(radios.map((r) => r.closest('label')!.textContent)).toEqual([
      `Stable namehttp://legion-pc.local${port}/api/v1/mcp`,
      `This address (may change)${window.location.origin}/api/v1/mcp`,
    ])
    expect(radios[0]).toBeChecked()
    expect(p.getByLabelText('Claude Code command')).toHaveTextContent(
      `claude mcp add --transport http mockbench http://legion-pc.local${port}/api/v1/mcp --header "Authorization: Bearer mbk_…"`,
    )
  })

  it('without one: only this address, and the token as the mbk_… placeholder', async () => {
    mount()
    const p = await panel()
    await p.findByText(`${window.location.origin}/api/v1/mcp`)
    expect(p.queryAllByRole('radio')).toHaveLength(0)
    expect(p.getByLabelText('Claude Code command')).toHaveTextContent('Bearer mbk_…')
  })

  it('the JSON tab gives an mcpServers entry with type, url and headers', async () => {
    const user = userEvent.setup()
    mount()
    const p = await panel()
    await user.click(await p.findByRole('tab', { name: 'JSON' }))
    const json = JSON.parse(p.getByLabelText('JSON config').textContent!) as unknown
    expect(json).toEqual({
      mcpServers: {
        mockbench: {
          type: 'http',
          url: `${window.location.origin}/api/v1/mcp`,
          headers: { Authorization: 'Bearer mbk_…' },
        },
      },
    })
    expect(p.getByLabelText('JSON config')).toHaveClass('mono')
  })
})
