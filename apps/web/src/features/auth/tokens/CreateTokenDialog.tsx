import type { TokenScope } from '@mockbench/api-contract'
import { useForm, useStore } from '@tanstack/react-form'
import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Eyebrow,
  Field,
  FormDialogFooter,
  Input,
  Select,
  SelectItem,
} from '../../../components/ui'
import { isApiError } from '../../../lib/api/errors'
import { ConnectAgent } from './ConnectAgent'
import { CopyBlock } from './CopyBlock'
import { useCreateToken, type CreateTokenInput } from './queries'

export const DEPLOY_HELP = 'Lets the agent change what everyone on the network receives'
export const SECRET_WARNING = 'You won’t see this again'
export const TOKEN_LIMIT = 'You already have 20 active tokens. Revoke one to create another.'

const EXPIRY_OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '365 days' },
  { value: 'never', label: 'Never' },
] as const
type Expiry = (typeof EXPIRY_OPTIONS)[number]['value']

interface Values {
  name: string
  draft: boolean
  deploy: boolean
  expiry: Expiry
}
const DEFAULTS: Values = { name: '', draft: true, deploy: false, expiry: '90' }

function nameProblem(name: string): string | undefined {
  const trimmed = name.trim()
  if (trimmed === '') return 'Give the token a name, such as the agent that will use it.'
  if (trimmed.length > 60) return 'At most 60 characters.'
  return undefined
}

export function toCreateInput(values: Values): CreateTokenInput {
  const scopes: TokenScope[] = ['read']
  if (values.draft) scopes.push('draft')
  if (values.deploy) scopes.push('deploy')
  return {
    name: values.name.trim(),
    scopes,
    expiresInDays: values.expiry === 'never' ? null : (Number(values.expiry) as 30 | 90 | 365),
  }
}

function ScopeBox({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  onChange?: (checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 has-disabled:cursor-not-allowed">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-signal disabled:opacity-60"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked)}
      />
      <span className="flex flex-col">
        <span className="mono text-control text-ink">{label}</span>
        <span className="text-small text-ink-3">{hint}</span>
      </span>
    </label>
  )
}

function CreateForm({ onCreated }: { onCreated: (secret: string) => void }) {
  const create = useCreateToken()
  const [failure, setFailure] = useState<string | null>(null)
  const form = useForm({
    defaultValues: DEFAULTS,
    onSubmit: async ({ value }) => {
      setFailure(null)
      try {
        const result = await create.mutateAsync(toCreateInput(value))
        onCreated(result.secret)
      } catch (error) {
        if (isApiError(error) && error.code === 'token_limit') setFailure(TOKEN_LIMIT)
        else setFailure(isApiError(error) ? error.message : 'Could not create the token.')
      }
    },
  })
  const name = useStore(form.store, (s) => s.values.name)
  const submitting = useStore(form.store, (s) => s.isSubmitting)

  return (
    <form
      noValidate
      aria-label="New API token"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (nameProblem(name)) return
        void form.handleSubmit()
      }}
    >
      <form.Field name="name" validators={{ onBlur: ({ value }) => nameProblem(value) }}>
        {(field) => (
          <Field
            label="Name"
            error={field.state.meta.errors[0]}
            hint="Such as “Claude Code on Dana’s laptop”."
          >
            <Input
              value={field.state.value}
              autoComplete="off"
              maxLength={60}
              onBlur={field.handleBlur}
              onChange={(e) => field.handleChange(e.target.value)}
            />
          </Field>
        )}
      </form.Field>

      <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
        <legend className="mb-2 p-0">
          <Eyebrow>Scopes</Eyebrow>
        </legend>
        <ScopeBox
          label="read"
          hint="See workspaces, projects, routes and versions. Always on."
          checked
          disabled
        />
        <form.Field name="draft">
          {(field) => (
            <ScopeBox
              label="draft"
              hint="Create and edit routes and cases, and publish versions"
              checked={field.state.value}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
        <form.Field name="deploy">
          {(field) => (
            <ScopeBox
              label="deploy"
              hint={DEPLOY_HELP}
              checked={field.state.value}
              onChange={field.handleChange}
            />
          )}
        </form.Field>
      </fieldset>

      <form.Field name="expiry">
        {(field) => (
          <div className="flex flex-col gap-1.25">
            <span className="text-small text-ink-2">Expires after</span>
            <div className="w-40">
              <Select
                value={field.state.value}
                aria-label="Expires after"
                onValueChange={(v) => field.handleChange(v as Expiry)}
              >
                {EXPIRY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </Select>
            </div>
          </div>
        )}
      </form.Field>

      <FormDialogFooter
        failure={failure}
        submitLabel={submitting ? 'Creating…' : 'Create token'}
        canSubmit={!submitting && nameProblem(name) === undefined}
      />
    </form>
  )
}

function Reveal({ secret }: { secret: string }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <CopyBlock text={secret} label="Token secret" />
        <p role="alert" className="m-0 text-small font-semibold text-warn">
          {SECRET_WARNING}. Copy it now, or set up your agent below.
        </p>
      </div>
      <section aria-label="Connect an AI agent" className="flex flex-col gap-2">
        <h3 className="m-0 text-control font-semibold">Connect an AI agent</h3>
        <ConnectAgent secret={secret} />
      </section>
      <DialogFooter>
        <DialogClose asChild>
          <Button>Done</Button>
        </DialogClose>
      </DialogFooter>
    </div>
  )
}

/** Create a token, then show its secret once with the connect panel pre-filled. */
export function CreateTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [secret, setSecret] = useState<string | null>(null)

  function change(next: boolean) {
    // Forget the secret the moment the dialog closes: it is never shown again.
    if (!next) setSecret(null)
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent
        title={secret ? 'Token created' : 'New API token'}
        description={
          secret
            ? 'This is the token’s secret. Anyone who has it can act as you, within its scopes.'
            : 'An agent or script uses the token to call this server as you.'
        }
        className={secret ? 'max-w-xl' : undefined}
        // The reveal must not close on an outside click: the secret would be lost.
        onInteractOutside={secret ? (e) => e.preventDefault() : undefined}
      >
        {secret ? <Reveal secret={secret} /> : <CreateForm onCreated={setSecret} />}
      </DialogContent>
    </Dialog>
  )
}
