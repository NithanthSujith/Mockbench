// The tool frame (MCP-01): `defineTool` declares a tool, and `runTool` wraps every call with the
// rules AGENT-ACCESS §8 sets for all of them — error mapping, the 100 KB output cap, one log line —
// so MCP-02 … MCP-04 only write the `run` body.
import type { AuthState } from '@mockbench/api-contract'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import type { z } from 'zod'
import type { Config } from '../config'
import type { Logger } from '../http/logger'
import { LoopbackError } from './client'
import type { LoopbackClient } from './client'

/** Serialised tool output past this many bytes is replaced by `{ truncated: true, hint }`. */
export const OUTPUT_CAP_BYTES = 100 * 1024

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What a tool's `run` gets besides its input. */
export interface ToolContext {
  client: LoopbackClient
  config: Config
  /** The caller, from the `auth.me` call the MCP gate made with their token. */
  caller: AuthState
  /** The MCP request's Host header (with port), for building URLs the agent can use. */
  requestHost: string | undefined
  /** `http` or `https`, as the MCP request arrived (honours `TRUST_PROXY`). */
  requestProtocol: string
  /** A project id, or a slug resolved through `projects.getBySlug`. */
  resolveProject(project: string): Promise<string>
}

export interface ToolDef<I extends z.ZodObject = z.ZodObject> {
  name: string
  title: string
  description: string
  /** Zod object for the arguments. Unknown keys are rejected by the SDK's validation. */
  input?: I
  annotations: ToolAnnotations
  /** The registry endpoint ids this tool reaches (the coverage test checks them). */
  endpoints: readonly string[]
  run(input: z.infer<I>, ctx: ToolContext): Promise<unknown>
}

export function defineTool<I extends z.ZodObject>(def: ToolDef<I>): ToolDef<I> {
  return def
}

export interface ToolResult {
  [key: string]: unknown
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

function text(value: unknown, isError = false): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    ...(isError ? { isError } : {}),
  }
}

/** Caps serialised output; past the cap the agent gets a hint to narrow the request instead. */
export function capOutput(value: unknown): unknown {
  const size = new TextEncoder().encode(JSON.stringify(value ?? null)).length
  if (size <= OUTPUT_CAP_BYTES) return value
  return {
    truncated: true,
    hint: `The result was ${Math.round(size / 1024)} KB, over the ${OUTPUT_CAP_BYTES / 1024} KB limit. Narrow the request: fetch one route or case instead of the whole project, filter, or page with a smaller limit.`,
  }
}

/** A loopback error as the agent sees it (AGENT-ACCESS §8): the envelope verbatim plus httpStatus. */
export function errorResult(err: LoopbackError): ToolResult {
  const out: Record<string, unknown> = { httpStatus: err.status, ...err.envelope }
  if (err.status === 403 && err.envelope.error === 'insufficient_scope') {
    out.hint =
      'This token lacks the scope named in details[0].required. Ask the user for a token that has it; do not try another way round.'
  }
  if (err.retryAfterSeconds !== null) out.retryAfterSeconds = err.retryAfterSeconds
  return text(out, true)
}

export function makeResolveProject(client: LoopbackClient): (project: string) => Promise<string> {
  return async (project) => {
    if (UUID.test(project)) return project
    const found = (await client.call('projects.getBySlug', { params: { slug: project } })) as {
      id: string
    }
    return found.id
  }
}

export interface RunToolOptions {
  log: Logger
  tokenId: string | null
  userId: string
  /** Called when the control plane says the token is no longer valid mid-request. */
  onUnauthenticated(): void
}

/** Runs one tool call with error mapping, the output cap and exactly one `plane: 'mcp'` log line. */
export async function runTool(
  tool: ToolDef,
  input: unknown,
  ctx: ToolContext,
  opts: RunToolOptions,
): Promise<ToolResult> {
  const started = process.hrtime.bigint()
  let outcome: 'ok' | 'tool_error' | 'error' = 'ok'
  try {
    return text(capOutput(await tool.run(input as never, ctx)))
  } catch (err) {
    if (err instanceof LoopbackError) {
      outcome = 'tool_error'
      if (err.status === 401) opts.onUnauthenticated()
      return errorResult(err)
    }
    outcome = 'error'
    opts.log.error({ err, tool: tool.name }, 'mcp tool failed')
    return text(
      {
        httpStatus: 500,
        error: 'internal_error',
        message: 'The tool failed unexpectedly. The server log has the details.',
        details: [],
      },
      true,
    )
  } finally {
    const ms = Number(process.hrtime.bigint() - started) / 1e6
    // Arguments are never logged: they can hold whole schemas or request bodies.
    opts.log.info(
      { plane: 'mcp', tool: tool.name, tokenId: opts.tokenId, userId: opts.userId, outcome, ms },
      'mcp tool call',
    )
  }
}
