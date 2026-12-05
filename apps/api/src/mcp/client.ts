// Loopback client (MCP-01, AGENT-ACCESS §3): every MCP tool reaches Mockbench by calling the control
// plane (or, for call_mock, the data plane) over HTTP on this machine, with the caller's own
// Authorization header. So every rule the web UI obeys applies to agents unchanged.
//
// Method, path and body come from the endpoint REGISTRY, never from hand-written paths, and each
// 2xx response is validated with the registry's response schema, then returned unchanged.
import { MAX_DELAY_MS, registry as defaultRegistry } from '@mockbench/api-contract'
import type { EndpointDef, ErrorEnvelope, Registry } from '@mockbench/api-contract'

/** Every loopback call gives up after this long (constant by design: MCP-01). */
export const LOOPBACK_TIMEOUT_MS = 10_000
/** call_mock waits longer: a case may itself delay its answer by up to MAX_DELAY_MS. */
export const MOCK_TIMEOUT_MS = MAX_DELAY_MS + LOOPBACK_TIMEOUT_MS

type Primitive = string | number | boolean
export type QueryValue = Primitive | null | undefined | readonly Primitive[]

export interface CallInput {
  params?: Record<string, unknown>
  query?: Record<string, QueryValue>
  body?: unknown
}

/** A non-2xx answer from the control plane, carried verbatim to the tool's error result. */
export class LoopbackError extends Error {
  readonly status: number
  readonly envelope: ErrorEnvelope
  /** From `Retry-After` on a 429, so the agent knows how long to wait. */
  readonly retryAfterSeconds: number | null

  constructor(status: number, envelope: ErrorEnvelope, retryAfterSeconds: number | null = null) {
    super(envelope.message)
    this.name = 'LoopbackError'
    this.status = status
    this.envelope = envelope
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export interface MockResponse {
  status: number
  headers: Record<string, string>
  /** The raw response text; call_mock (MCP-04) decides how to present it. */
  body: string
}

export interface LoopbackClient {
  /** Calls one registry endpoint; resolves with its validated 2xx body as sent, throws LoopbackError otherwise. */
  call(endpointId: string, input?: CallInput): Promise<unknown>
  /** Calls the data plane at `/mock/:slug/<path>` (MCP-04 call_mock). Never an arbitrary URL. */
  callMock(
    slug: string,
    method: string,
    path: string,
    options?: {
      query?: Record<string, QueryValue>
      headers?: Record<string, string>
      body?: string
    },
  ): Promise<MockResponse>
}

export interface LoopbackOptions {
  /** `http://<loopback>:<port>`, no trailing slash. */
  origin: string
  /** The caller's `Authorization` header, forwarded as is. */
  authorization: string
  /** Forwarded as `X-Request-Id`, so one agent action is traceable across MCP and control-plane logs. */
  requestId: string
  registry?: Registry
  fetch?: typeof globalThis.fetch
}

function buildPath(template: string, params: Record<string, unknown> = {}): string {
  return template.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined || value === null || value === '') {
      throw new Error(`Missing path parameter "${name}" for ${template}`)
    }
    return encodeURIComponent(String(value))
  })
}

function buildQuery(query: Record<string, QueryValue> = {}): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) for (const v of value) search.append(key, String(v))
    else search.append(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

function toEnvelope(status: number, text: string): ErrorEnvelope {
  try {
    const parsed = JSON.parse(text) as Partial<ErrorEnvelope>
    if (typeof parsed.error === 'string' && typeof parsed.message === 'string') {
      return {
        error: parsed.error,
        message: parsed.message,
        details: Array.isArray(parsed.details) ? parsed.details : [],
      }
    }
  } catch {
    // fall through: not an envelope
  }
  return { error: 'upstream_error', message: `The server answered HTTP ${status}.`, details: [] }
}

function retryAfter(res: Response): number | null {
  const raw = res.headers.get('retry-after')
  if (raw === null) return null
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * The data-plane URL for `call_mock`. Whatever `path` holds, the result stays on `origin` and under
 * `/mock/<slug>/`: the tool validates `path` first, and this check is the backstop (a URL parser
 * resolves `..`, `%2e%2e` and `\` the same way the server would).
 */
export function mockUrl(
  origin: string,
  slug: string,
  path: string,
  query?: Record<string, QueryValue>,
): string {
  const prefix = `/mock/${encodeURIComponent(slug)}/`
  const url = `${origin}${prefix}${path.replace(/^\/+/, '')}${buildQuery(query)}`
  const parsed = new URL(url)
  if (parsed.origin !== new URL(origin).origin || !parsed.pathname.startsWith(prefix)) {
    throw new Error(`Refusing a mock URL outside ${prefix}`)
  }
  return url
}

export function createLoopbackClient(options: LoopbackOptions): LoopbackClient {
  const reg = options.registry ?? defaultRegistry
  const doFetch = options.fetch ?? globalThis.fetch
  const baseHeaders = {
    Authorization: options.authorization,
    'X-Request-Id': options.requestId,
  }

  return {
    async call(endpointId, input = {}) {
      const endpoint = reg.get(endpointId) as EndpointDef
      const url = `${options.origin}/api/v1${buildPath(endpoint.path, input.params)}${buildQuery(input.query)}`
      const headers: Record<string, string> = { ...baseHeaders, Accept: 'application/json' }
      let body: string | undefined
      if (input.body !== undefined) {
        headers['Content-Type'] = 'application/json'
        body = JSON.stringify(input.body)
      }
      const res = await doFetch(url, {
        method: endpoint.method,
        headers,
        body,
        signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
      })
      const text = await res.text()
      if (!res.ok)
        throw new LoopbackError(res.status, toEnvelope(res.status, text), retryAfter(res))
      const schema = endpoint.responses[res.status]
      if (!schema || text === '') return undefined
      // Validated against the registry, but returned as the control plane sent it: Zod would rebuild
      // objects in schema key order, and the agent should see exactly what REST returns (MCP-02:
      // export_project equals the REST export byte for byte). No response schema transforms values.
      const json: unknown = JSON.parse(text)
      schema.parse(json)
      return json
    },

    async callMock(slug, method, path, opts = {}) {
      const url = mockUrl(options.origin, slug, path, opts.query)
      // The data plane is unauthenticated: the token is never sent there.
      let res: Response
      try {
        res = await doFetch(url, {
          method,
          headers: { ...opts.headers, 'X-Request-Id': options.requestId },
          body: opts.body,
          signal: AbortSignal.timeout(MOCK_TIMEOUT_MS),
        })
      } catch (err) {
        if ((err as Error).name !== 'TimeoutError') throw err
        throw new LoopbackError(504, {
          error: 'mock_timeout',
          message: `The mock did not answer within ${MOCK_TIMEOUT_MS / 1000} s.`,
          details: [],
        })
      }
      const headers: Record<string, string> = {}
      res.headers.forEach((value, key) => {
        headers[key] = value
      })
      return { status: res.status, headers, body: await res.text() }
    },
  }
}
