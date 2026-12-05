// The MCP router (MCP-01, ADR 0023, AGENT-ACCESS §3): `/api/v1/mcp` speaks MCP over stateless
// streamable HTTP — a new server and transport per request, JSON responses, no session id.
//
// Middleware order: request id -> bearer gate -> transport -> error handler. It is mounted BEFORE the
// control plane, so the control plane's CSRF, cookie and session steps never see MCP requests, and it
// never reads a cookie. Tools reach Mockbench only through the loopback client (./client.ts), with
// the caller's own token: this layer never imports control-plane or data-plane modules.
import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { AuthState } from '@mockbench/api-contract'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import express from 'express'
import type { NextFunction, Request, Response, Router } from 'express'
import pkg from '../../package.json' with { type: 'json' }
import type { Config } from '../config'
import { IMPORT_BODY_LIMIT, readJsonBody } from '../http/body'
import { HttpError, errorBody, isHttpError } from '../http/errors'
import type { Logger } from '../http/logger'
import { LoopbackError, createLoopbackClient } from './client'
import { makeResolveProject, runTool } from './tool'
import type { ToolDef } from './tool'
import { tools as defaultTools } from './tools'

export interface McpRouterDeps {
  config: Config
  logger: Logger
  /** Override the tool set (tests). Default: every tool in ./tools. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tools?: readonly ToolDef<any>[]
  /** Override the loopback fetch (tests). */
  fetch?: typeof globalThis.fetch
}

const BEARER = /^Bearer[ ]+(\S+)[ ]*$/i

const unauthenticated = () =>
  new HttpError(
    401,
    'unauthenticated',
    'Send an API token as "Authorization: Bearer mbk_…". Create one under Account → API tokens.',
    [],
    { 'WWW-Authenticate': 'Bearer' },
  )

/** JSON-RPC methods for which the gate checks the token with one `auth.me` call before the transport. */
const CHECKED_METHODS = new Set(['initialize', 'tools/call'])

function rpcMethods(body: unknown): string[] {
  const messages = Array.isArray(body) ? body : [body]
  return messages.flatMap((m) =>
    m && typeof m === 'object' && typeof (m as { method?: unknown }).method === 'string'
      ? [(m as { method: string }).method]
      : [],
  )
}

/** Where the loopback calls go: this process, on the port the MCP request itself arrived on. */
function loopbackOrigin(config: Config, req: Request): string {
  const host = ['0.0.0.0', '::', ''].includes(config.host) ? '127.0.0.1' : config.host
  const port = req.socket.localPort ?? config.port
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`
}

export function mcpRouter(deps: McpRouterDeps): Router {
  const { config, logger } = deps
  const toolset = deps.tools ?? defaultTools
  const router = express.Router()

  router.use((req, res, next) => {
    const incoming = req.get('x-request-id')
    const id = incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming) ? incoming : randomUUID()
    req.requestId = id
    res.setHeader('X-Request-Id', id)
    req.log = logger.child({ requestId: id })
    next()
  })

  router.all('/', async (req, res) => {
    if (req.method !== 'POST') {
      throw new HttpError(
        405,
        'method_not_allowed',
        'The MCP endpoint is stateless: send each message as a POST.',
        [],
        { Allow: 'POST' },
      )
    }

    // Bearer gate. Cookies are never read here: a session alone gets 401.
    const authorization = req.get('authorization')
    if (!authorization || !BEARER.test(authorization)) throw unauthenticated()

    const body = await readJsonBody(req, IMPORT_BODY_LIMIT)
    const client = createLoopbackClient({
      origin: loopbackOrigin(config, req),
      authorization,
      requestId: req.requestId,
      fetch: deps.fetch,
    })

    // initialize and tools/call check the token first, so a bad one fails at the transport with 401
    // (the client then asks for re-authentication) rather than inside a tool result.
    let caller: AuthState | null = null
    if (rpcMethods(body).some((m) => CHECKED_METHODS.has(m))) {
      try {
        caller = (await client.call('auth.me')) as AuthState
      } catch (err) {
        if (err instanceof LoopbackError && err.status === 401) throw unauthenticated()
        if (err instanceof LoopbackError) {
          const { error, message, details } = err.envelope
          throw new HttpError(err.status, error, message, details)
        }
        throw err
      }
    }

    // A token revoked between the gate and a tool's own loopback call still ends as HTTP 401.
    let revokedMidRequest = false
    const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response
    res.writeHead = ((status: number, ...rest: unknown[]) => {
      if (!revokedMidRequest) return writeHead(status, ...rest)
      res.setHeader('WWW-Authenticate', 'Bearer')
      return writeHead(401, ...rest)
    }) as typeof res.writeHead

    const server = new McpServer({ name: 'mockbench', version: pkg.version })
    const resolveProject = makeResolveProject(client)
    for (const tool of toolset) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.input,
          annotations: tool.annotations,
        },
        async (args: unknown) => {
          // The gate ran auth.me for every request carrying tools/call, so caller is set here.
          const who = caller as AuthState
          return runTool(
            tool,
            args ?? {},
            {
              client,
              config,
              caller: who,
              requestHost: req.get('host'),
              requestProtocol: req.protocol,
              resolveProject,
            },
            {
              log: req.log,
              tokenId: who.token?.id ?? null,
              userId: who.user.id,
              onUnauthenticated: () => {
                revokedMidRequest = true
              },
            },
          )
        },
      )
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.on('close', () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    // The SDK reads `req.auth` as its own AuthInfo; this router never sets it (the token goes to the
    // loopback client instead), so the Express augmentation of `auth` does not apply here.
    await transport.handleRequest(req as unknown as IncomingMessage, res, body)
  })

  router.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err)
    if (isHttpError(err)) {
      for (const [k, v] of Object.entries(err.headers)) res.setHeader(k, v)
      res.status(err.status).json(errorBody(err.code, err.message, err.details))
      return
    }
    req.log.error({ err }, 'mcp request failed')
    res.status(500).json(errorBody('internal_error', 'Something went wrong on the server.'))
  })

  return router
}
