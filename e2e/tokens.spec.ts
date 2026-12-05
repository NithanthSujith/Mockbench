import { expect, ORIGIN, test } from './fixtures'
import { signInAsOwner } from './support/owner'

/**
 * AUTH-06 against the real stack. The browser is at http://mockbench.lan.test:<port>: plain HTTP on a
 * name that is not loopback, so not a secure context. navigator.clipboard is missing and the copy
 * button must fall back (ADR 0025). The stack runs from .env.example, where MOCKBENCH_HOSTNAME is
 * unset, so the panel offers only the address the page was opened at.
 */
test('create a token, copy the connect command, use the token, revoke it', async ({
  page,
  request,
}) => {
  await signInAsOwner(page.context())
  // Record what each copy put on the clipboard: the selection when the copy event fires.
  await page.addInitScript(() => {
    const w = window as unknown as { __copied: string[] }
    w.__copied = []
    document.addEventListener('copy', () =>
      w.__copied.push(window.getSelection()?.toString() ?? ''),
    )
  })

  await page.goto('/account/tokens')
  await expect(page.locator('[data-screen="auth/TokensScreen"]')).toBeVisible()
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false)
  expect(await page.evaluate(() => typeof navigator.clipboard)).toBe('undefined')

  await page.getByRole('button', { name: 'New token' }).click()
  const dialog = page.getByRole('dialog', { name: 'New API token' })
  const name = `e2e agent ${Date.now()}`
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
  await expect(dialog.getByRole('checkbox', { name: /^deploy/ })).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Create token' }).click()

  const reveal = page.getByRole('dialog', { name: 'Token created' })
  const secret = (await reveal.getByLabel('Token secret', { exact: true }).textContent()) ?? ''
  expect(secret).toMatch(/^mbk_/)
  const command = `claude mcp add --transport http mockbench ${ORIGIN}/api/v1/mcp --header "Authorization: Bearer ${secret}"`
  await expect(reveal.getByLabel('Claude Code command', { exact: true })).toHaveText(command)

  await reveal.getByRole('button', { name: 'Copy Claude Code command' }).click()
  await expect(page.getByText('Copied', { exact: true })).toBeVisible()
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)
  expect(copied).toEqual([command])

  // The secret works as a bearer token, with exactly the ticked scopes.
  const bearer = { Authorization: `Bearer ${secret}` }
  const me = await request.get('/api/v1/auth/me', { headers: bearer })
  expect(me.status()).toBe(200)
  expect((await me.json()) as unknown).toMatchObject({ token: { name, scopes: ['read', 'draft'] } })

  // Closed, the secret is gone for good: only the prefix is listed.
  await reveal.getByRole('button', { name: 'Done' }).click()
  const table = page.getByRole('table', { name: 'API tokens' })
  const row = table.getByRole('row').filter({ hasText: name })
  await expect(row).toContainText(`${secret.slice(0, 12)}…`)
  await page.reload()
  await expect(row).toBeVisible()
  await expect(page.locator('body')).not.toContainText(secret)

  // Revoke: confirm, the row moves to the revoked group, and the token stops working.
  await row.getByRole('button', { name: `Revoke ${name}` }).click()
  await page
    .getByRole('dialog', { name: 'Revoke token' })
    .getByRole('button', { name: 'Revoke' })
    .click()
  await expect(row).toHaveAttribute('data-state', 'revoked')
  expect((await request.get('/api/v1/auth/me', { headers: bearer })).status()).toBe(401)
})
