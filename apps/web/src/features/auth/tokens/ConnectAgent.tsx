import { useState } from 'react'
import { Segmented, Spinner } from '../../../components/ui'
import { mcpUrlCandidates } from '../../../lib/mcp-url'
import { CopyBlock } from './CopyBlock'
import { useInstance } from './queries'

/** What the panel shows in place of the secret outside the one-time reveal. */
export const TOKEN_PLACEHOLDER = 'mbk_…'
const SERVER_NAME = 'mockbench'

type Format = 'claude' | 'json'

export function claudeCodeCommand(url: string, token: string): string {
  return `claude mcp add --transport http ${SERVER_NAME} ${url} --header "Authorization: Bearer ${token}"`
}

export function jsonConfig(url: string, token: string): string {
  const config = {
    mcpServers: {
      [SERVER_NAME]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
    },
  }
  return JSON.stringify(config, null, 2)
}

/**
 * "Connect an AI agent": the MCP address (stable name first) and a ready-to-paste Claude Code
 * command or JSON config. `secret` is filled in only in the create dialog's one-time reveal.
 */
export function ConnectAgent({ secret }: { secret?: string }) {
  const instance = useInstance()
  const [format, setFormat] = useState<Format>('claude')
  const [chosen, setChosen] = useState(0)

  if (instance.isPending) return <Spinner label="Loading the server address" />

  const candidates = mcpUrlCandidates(instance.data?.hostname ?? null)
  const picked = candidates[Math.min(chosen, candidates.length - 1)]!
  const token = secret ?? TOKEN_PLACEHOLDER
  const text =
    format === 'claude' ? claudeCodeCommand(picked.url, token) : jsonConfig(picked.url, token)
  const hasStable = candidates[0]?.kind === 'stable'

  return (
    <div data-slot="connect-agent" className="flex flex-col gap-3">
      {candidates.length > 1 ? (
        <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend className="mb-1.5 p-0 text-small text-ink-2">MCP address</legend>
          {candidates.map((c, i) => (
            <label key={c.url} className="flex cursor-pointer items-baseline gap-2 text-control">
              <input
                type="radio"
                name="mcp-address"
                className="size-3.5 translate-y-0.5 accent-signal"
                checked={picked.url === c.url}
                onChange={() => setChosen(i)}
              />
              <span className="shrink-0 text-ink-2">{c.label}</span>
              <span className="mono min-w-0 break-all text-small text-ink">{c.url}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="m-0 flex flex-wrap items-baseline gap-2 text-control">
          <span className="text-ink-2">{picked.label}</span>
          <span data-slot="mcp-url" className="mono break-all text-small text-ink">
            {picked.url}
          </span>
        </p>
      )}

      <Segmented
        label="Config format"
        value={format}
        onValueChange={(v) => setFormat(v as Format)}
        items={[
          { value: 'claude', label: 'Claude Code' },
          { value: 'json', label: 'JSON' },
        ]}
        className="self-start"
      />
      <CopyBlock text={text} label={format === 'claude' ? 'Claude Code command' : 'JSON config'} />
      {secret ? null : (
        <p className="m-0 text-small text-ink-3">
          Replace <span className="mono">{TOKEN_PLACEHOLDER}</span> with a token's secret. It is
          shown once, when you create the token.
        </p>
      )}
      <p className="m-0 text-small text-ink-3">
        {hasStable
          ? 'The stable name keeps a saved config working when this machine’s IP changes.'
          : 'This address can change when the network gives the machine a new IP.'}{' '}
        Most computers answer to <span className="mono">&lt;hostname&gt;.local</span> on a LAN; set
        it as <span className="mono">MOCKBENCH_HOSTNAME</span> (setup asks for it). For a permanent
        box, a DHCP reservation on the router also keeps the IP fixed.
      </p>
    </div>
  )
}
