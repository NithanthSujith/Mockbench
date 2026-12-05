// Release and testing tools (MCP-04, AGENT-ACCESS §6.5–6.6): publish, compare, deploy or roll back,
// then call the deployed mock and read the request log. Deploying needs the token's `deploy` scope;
// the control plane enforces it, exactly as for a REST call with the same token.
import { Id, JsonValue, MOCK_HEADERS, Method, Slug, endpoints } from '@mockbench/api-contract'
import { z } from 'zod'
import { defineTool } from '../tool'

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const
const READ = { readOnlyHint: true, openWorldHint: false } as const

const ProjectRef = z.string().min(1).describe('The project slug (as in /mock/<slug>) or its id')

/** A version without its `snapshot`: the summary fields only. */
function withoutSnapshot(version: unknown): Record<string, unknown> {
  const summary = { ...(version as Record<string, unknown>) }
  delete summary.snapshot
  return summary
}

// ---------- 6.5 Release ----------

export const publishVersion = defineTool({
  name: 'publish_version',
  title: 'Publish a version',
  description:
    "Freeze the project's draft into an immutable version and return its summary (id, label, counts; get_version has the content). Publishing NEVER deploys: consumers see nothing until deploy_version. If a case is invalid the answer is 422 publish_invalid, and details[] names each case (routeId, caseId, caseName, issues): fix exactly those cases and publish again. 422 baked_too_large means the generated bodies are too big: shrink the named cases (fewer array items, smaller strings).",
  input: endpoints.versions.publish.body.extend({ project: ProjectRef }),
  annotations: WRITE,
  endpoints: ['versions.publish'],
  async run({ project, ...body }, ctx) {
    const projectId = await ctx.resolveProject(project)
    const version = await ctx.client.call('versions.publish', { params: { projectId }, body })
    // The summary only: with the snapshot a big project would hit the output cap and the agent
    // would lose the new version's id. get_version has includeSnapshot for the content.
    return withoutSnapshot(version)
  },
})

export const listVersions = defineTool({
  name: 'list_versions',
  title: 'List versions',
  description:
    "A project's published versions, newest first; isActive marks the deployed one. When nextCursor is not null, call again with it as cursor.",
  input: endpoints.versions.list.query.extend({ project: ProjectRef }),
  annotations: READ,
  endpoints: ['versions.list'],
  async run({ project, limit, cursor }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('versions.list', { params: { projectId }, query: { limit, cursor } })
  },
})

export const getVersion = defineTool({
  name: 'get_version',
  title: 'Get a version',
  description:
    'One version: label, notes, counts and whether it is active. includeSnapshot: true adds the full frozen content (routes, cases, baked bodies), which can be large and come back as truncated; diff_versions is usually what you want.',
  input: z.strictObject({
    versionId: Id,
    includeSnapshot: z.boolean().default(false),
  }),
  annotations: READ,
  endpoints: ['versions.get'],
  async run({ versionId, includeSnapshot }, ctx) {
    const version = await ctx.client.call('versions.get', { params: { versionId } })
    return includeSnapshot ? version : withoutSnapshot(version)
  },
})

export const diffVersions = defineTool({
  name: 'diff_versions',
  title: 'Compare two versions',
  description:
    'What changed from one version (fromId) to another (toId) of the same project: routes and cases added, removed and changed. Run it against the active version before deploy_version, and summarise it for the user.',
  input: endpoints.versions.diff.params,
  annotations: READ,
  endpoints: ['versions.diff'],
  async run(params, ctx) {
    return ctx.client.call('versions.diff', { params })
  },
})

export const deployVersion = defineTool({
  name: 'deploy_version',
  title: 'Deploy a version',
  description:
    "Make a version live: everyone on the network calling /mock/<slug>/… gets it from the next request. This is also how to roll back (deploy an older version). BEFORE calling, get the user's explicit go-ahead: name the version (its label) and summarise diff_versions against the active version. Deploying the version that is already active changes nothing. Needs a token with the deploy scope; without it the answer is 403 insufficient_scope, so ask the user for such a token.",
  input: endpoints.deploy.create.body.extend({ project: ProjectRef }),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  endpoints: ['deploy.create'],
  async run({ project, versionId }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('deploy.create', { params: { projectId }, body: { versionId } })
  },
})

export const listDeployments = defineTool({
  name: 'list_deployments',
  title: 'List deployments',
  description:
    "A project's deploy history, newest first: which version went live when, by whom, and through which token. When nextCursor is not null, call again with it as cursor.",
  input: endpoints.deployments.list.query.extend({ project: ProjectRef }),
  annotations: READ,
  endpoints: ['deployments.list'],
  async run({ project, limit, cursor }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('deployments.list', {
      params: { projectId },
      query: { limit, cursor },
    })
  },
})

export const flushCache = defineTool({
  name: 'flush_cache',
  title: 'Flush the mock cache',
  description:
    "Drop this server's cached copy of the deployed version, so the next mock request reloads it. Rarely needed: deploying already does this. Safe to repeat.",
  input: z.strictObject({ project: ProjectRef }),
  annotations: { ...WRITE, idempotentHint: true },
  endpoints: ['cache.flush'],
  async run({ project }, ctx) {
    const projectId = await ctx.resolveProject(project)
    await ctx.client.call('cache.flush', { params: { projectId } })
    return { flushed: true, projectId }
  },
})

// ---------- 6.6 Testing ----------

/** Longest `path` call_mock accepts. */
export const MAX_MOCK_PATH = 2048
/** call_mock returns at most this much of a response body. */
export const MOCK_BODY_CAP_BYTES = 64 * 1024

/**
 * Headers call_mock never forwards: the first three by rule (AGENT-ACCESS §6.6), the rest because
 * the HTTP client sets them itself and refuses a caller's value.
 */
const DROPPED_HEADERS = new Set([
  'host',
  'authorization',
  'cookie',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'expect',
])

/** Why `path` is refused, or null. A URL parser treats `\` as `/` and `%2e` as `.`, so check both. */
export function mockPathProblem(path: string): string | null {
  if (!path.startsWith('/')) return 'path must start with /'
  if (path.length > MAX_MOCK_PATH) return `path must be at most ${MAX_MOCK_PATH} characters`
  if (path.includes('://'))
    return 'path must not contain a scheme (://); it is relative to the mock'
  if (/[?#]/.test(path)) return 'path must not contain ? or #; put query parameters in query'
  const segments = path.replace(/%2e/gi, '.').split(/[\\/]/)
  if (segments.includes('..')) return 'path must not contain a .. segment'
  return null
}

const QueryScalar = z.union([z.string(), z.number(), z.boolean()])

export const callMock = defineTool({
  name: 'call_mock',
  title: 'Call the deployed mock',
  description:
    'Send one request to /mock/<project><path> on this server and get { status, headers, body, durationMs, mockError } back. It hits the DEPLOYED version only: to check an unpublished draft use preview_case. case picks a case by name or id (X-Mock-Case); status picks the first case with that status code (X-Mock-Status). mockError: true means the mock server itself answered (no deployment, unknown route, unknown case) rather than one of your cases. body is parsed JSON when the response is JSON, otherwise text, cut at 64 KB. Host, Authorization and Cookie headers are never sent.',
  input: z
    .strictObject({
      project: Slug.describe('The project slug, as in /mock/<slug>'),
      method: Method,
      path: z
        .string()
        .superRefine((path, ctx) => {
          const problem = mockPathProblem(path)
          if (problem) ctx.addIssue({ code: 'custom', message: problem })
        })
        .describe('The route path after /mock/<slug>, starting with /, e.g. /users/7'),
      query: z.record(z.string(), z.union([QueryScalar, z.array(QueryScalar)])).optional(),
      headers: z
        .record(
          z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, 'a valid header name'),
          z.string().regex(/^[^\r\n\0]*$/, 'no line breaks'),
        )
        .optional(),
      body: JsonValue.optional().describe(
        'A JSON value (sent as application/json) or a string (sent as is)',
      ),
      case: z.string().min(1).max(200).optional().describe('A case name or id'),
      status: z.number().int().min(100).max(599).optional(),
    })
    .superRefine((input, ctx) => {
      if (input.body !== undefined && input.method === 'GET') {
        ctx.addIssue({ code: 'custom', path: ['body'], message: 'a GET request has no body' })
      }
    }),
  annotations: READ,
  endpoints: [],
  async run(input, ctx) {
    const headers: Record<string, string> = {}
    const droppedHeaders: string[] = []
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (DROPPED_HEADERS.has(name.toLowerCase())) droppedHeaders.push(name)
      else headers[name] = value
    }
    const has = (name: string) => Object.keys(headers).some((h) => h.toLowerCase() === name)
    if (input.case !== undefined) headers[MOCK_HEADERS.case] = input.case
    if (input.status !== undefined) headers[MOCK_HEADERS.status] = String(input.status)

    let body: string | undefined
    if (input.body !== undefined) {
      if (typeof input.body === 'string') body = input.body
      else {
        body = JSON.stringify(input.body)
        if (!has('content-type')) headers['Content-Type'] = 'application/json'
      }
    }

    const started = performance.now()
    const res = await ctx.client.callMock(input.project, input.method, input.path, {
      query: input.query,
      headers,
      body,
    })
    const durationMs = Math.round(performance.now() - started)

    const bytes = new TextEncoder().encode(res.body)
    const bodyTruncated = bytes.length > MOCK_BODY_CAP_BYTES
    let out: unknown = res.body
    if (bodyTruncated) {
      out = new TextDecoder().decode(bytes.subarray(0, MOCK_BODY_CAP_BYTES))
    } else if (res.body === '') {
      out = null
    } else if (/[/+]json\b/i.test(res.headers['content-type'] ?? '')) {
      try {
        out = JSON.parse(res.body)
      } catch {
        // not valid JSON after all: return the text
      }
    }

    return {
      status: res.status,
      headers: res.headers,
      body: out,
      durationMs,
      mockError: res.headers[MOCK_HEADERS.error.toLowerCase()] === 'true',
      ...(bodyTruncated ? { bodyTruncated: true, bodyBytes: bytes.length } : {}),
      ...(droppedHeaders.length > 0 ? { droppedHeaders } : {}),
    }
  },
})

const listRequestsQuery = endpoints.requests.list.query

export const listRequests = defineTool({
  name: 'list_requests',
  title: 'List mock requests',
  description:
    "The project's request log, newest first: every call to its mocks (call_mock included) with method, path, status, the case that answered and timing. Filter by status (404, or a class like 4xx), method, path (substring), since (ISO time) or mockError. Entries appear within about a second.",
  input: listRequestsQuery.extend({
    project: ProjectRef,
    mockError: z
      .union([z.boolean(), listRequestsQuery.shape.mockError.unwrap()])
      .optional()
      .describe('true: only answers from the mock server itself (mockError)'),
  }),
  annotations: READ,
  endpoints: ['requests.list'],
  async run({ project, mockError, ...query }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('requests.list', {
      params: { projectId },
      query: { ...query, mockError: mockError === undefined ? undefined : String(mockError) },
    })
  },
})

export const releaseTools = [
  publishVersion,
  listVersions,
  getVersion,
  diffVersions,
  deployVersion,
  listDeployments,
  flushCache,
  callMock,
  listRequests,
] as const
