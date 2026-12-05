// Authoring tools (MCP-03, AGENT-ACCESS §6.2–6.4): build a whole draft. Every write goes through the
// loopback client, so the caller's role and the token's `draft` scope apply exactly as in REST.
import { Id, JsonValue, endpoints } from '@mockbench/api-contract'
import type { Preset, Project, ResponseCase, Route } from '@mockbench/api-contract'
import { z } from 'zod'
import { UUID, defineTool } from '../tool'
import type { ToolContext } from '../tool'

/** A write that adds or changes draft content; the client need not confirm. */
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const
/** A write the client should confirm (⚠ in AGENT-ACCESS §6). */
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const
const READ = { readOnlyHint: true, openWorldHint: false } as const

const ProjectRef = z.string().min(1).describe('The project slug (as in /mock/<slug>) or its id')

interface Page<T> {
  items: T[]
  nextCursor: string | null
}

const caseCreate = endpoints.cases.create.body
const caseUpdate = endpoints.cases.update.body.omit({ isDefault: true })

const NO_BODY_204 =
  'A 204 response sends no body, so it takes no example. Leave out example (and schema) for a 204 case.'
const BOTH_SCHEMA_AND_EXAMPLE =
  'Give either schema or example, not both: example is a JSON sample the server turns into a schema.'

/** `schema` and `example` are mutually exclusive, and a 204 case takes no example (input errors). */
function exampleRules(
  input: { schema?: unknown; example?: unknown; statusCode?: number },
  ctx: z.RefinementCtx,
) {
  if (input.schema !== undefined && input.example !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['example'], message: BOTH_SCHEMA_AND_EXAMPLE })
  }
  if (input.example !== undefined && input.statusCode === 204) {
    ctx.addIssue({ code: 'custom', path: ['example'], message: NO_BODY_204 })
  }
}

const Example = JsonValue.describe(
  'Any JSON value shaped like the response body you want. The server infers a MockSchema from it (see mockbench://docs/mock-schema). Prefer this to writing a schema by hand.',
)

/**
 * Infers a schema from `example` when one is given. A `422` (say, a sample past the depth limit)
 * propagates as the tool's error, before any case is created or changed.
 */
async function schemaFromExample(example: unknown, ctx: ToolContext) {
  if (example === undefined) return null
  return (await ctx.client.call('schema.infer', { body: { sample: example } })) as {
    schema: unknown
    warnings: unknown[]
  }
}

/** The enabled presets of a project, as `schema.preview` takes them. */
async function enabledPresets(projectId: string, ctx: ToolContext) {
  const page = (await ctx.client.call('presets.list', {
    params: { projectId },
  })) as Page<Preset>
  return page.items
    .filter((p) => p.isEnabled)
    .map((p) => ({ rules: p.rules, priority: p.priority }))
}

async function preview(
  schema: unknown,
  project: Project | null,
  ctx: ToolContext,
): Promise<unknown> {
  const body: Record<string, unknown> = { schema }
  if (project) {
    const presets = await enabledPresets(project.id, ctx)
    body.settings = { indexing: project.settings.indexing, mode: project.settings.mode }
    body.components = project.components
    body.projectId = project.id
    if (presets.length > 0) body.presets = presets
  }
  const out = (await ctx.client.call('schema.preview', { body })) as { json: string }
  return JSON.parse(out.json)
}

// ---------- 6.2 Projects and workspaces ----------

export const createProject = defineTool({
  name: 'create_project',
  title: 'Create a project',
  description:
    'A new project in a workspace. The slug is its address: deployed mocks answer at /mock/<slug>/…. A taken slug returns 409 slug_taken; a reserved one 422 slug_reserved.',
  input: endpoints.projects.create.body,
  annotations: WRITE,
  endpoints: ['projects.create'],
  async run(input, ctx) {
    return ctx.client.call('projects.create', { body: input })
  },
})

export const updateProject = defineTool({
  name: 'update_project',
  title: 'Update a project',
  description:
    "Edit a project's name, description, settings (merged per key) or components (replaced whole). Settings and components affect the NEXT PUBLISH only: the deployed mock keeps answering from its version until a new one is published and deployed.",
  input: endpoints.projects.update.body
    .omit({ slug: true, workspaceId: true })
    .extend({ project: ProjectRef }),
  annotations: WRITE,
  endpoints: ['projects.update'],
  async run({ project, ...body }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('projects.update', { params: { projectId }, body })
  },
})

export const importProject = defineTool({
  name: 'import_project',
  title: 'Import a project',
  description:
    'Create a project from a .mockbench.json document (as export_project returns). slug and name override the document’s own.',
  input: endpoints.projects.import.body,
  annotations: WRITE,
  endpoints: ['projects.import'],
  async run(input, ctx) {
    return ctx.client.call('projects.import', { body: input })
  },
})

export const createWorkspace = defineTool({
  name: 'create_workspace',
  title: 'Create a workspace',
  description:
    'A new workspace, owned by the user. Rarely what is wanted: projects normally go in an existing workspace (list_workspaces). Only create one when the user asks for it.',
  input: endpoints.workspaces.create.body,
  annotations: DESTRUCTIVE,
  endpoints: ['workspaces.create'],
  async run(input, ctx) {
    return ctx.client.call('workspaces.create', { body: input })
  },
})

// ---------- 6.3 Routes and cases ----------

export const createRoute = defineTool({
  name: 'create_route',
  title: 'Create a route',
  description:
    'A route (method + path, e.g. GET /users/:id) in a project\'s draft. It is created with a default case named "OK" (status 200, empty object body), which the result includes: update that case or add more with create_case. A clash with an existing route returns 409 route_conflict naming it in details[0].routeId.',
  input: endpoints.routes.create.body.extend({ project: ProjectRef }),
  annotations: WRITE,
  endpoints: ['routes.create'],
  async run({ project, ...body }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('routes.create', { params: { projectId }, body })
  },
})

export const updateRoute = defineTool({
  name: 'update_route',
  title: 'Update a route',
  description:
    "Change a route's method, path or description. A clash returns 409 route_conflict naming the other route in details[0].routeId.",
  input: endpoints.routes.update.body.extend({ routeId: Id }),
  annotations: WRITE,
  endpoints: ['routes.update'],
  async run({ routeId, ...body }, ctx) {
    return ctx.client.call('routes.update', { params: { routeId }, body })
  },
})

export const duplicateRoute = defineTool({
  name: 'duplicate_route',
  title: 'Duplicate a route',
  description:
    'Deep-copy a route with all its cases. Without a path the server picks a free one (…-copy).',
  input: endpoints.routes.duplicate.body.extend({ routeId: Id }),
  annotations: WRITE,
  endpoints: ['routes.duplicate'],
  async run({ routeId, ...body }, ctx) {
    return ctx.client.call('routes.duplicate', { params: { routeId }, body })
  },
})

export const deleteRoute = defineTool({
  name: 'delete_route',
  title: 'Delete a route',
  description:
    'Delete a route and its cases from the draft. Published versions keep it; the deployed mock keeps answering it until a version without it is deployed.',
  input: z.strictObject({ routeId: Id }),
  annotations: DESTRUCTIVE,
  endpoints: ['routes.delete'],
  async run({ routeId }, ctx) {
    await ctx.client.call('routes.delete', { params: { routeId } })
    return { deleted: true, routeId }
  },
})

export const createCase = defineTool({
  name: 'create_case',
  title: 'Create a case',
  description:
    'Add a response case to a route: a name, any status code (404, 500, …), and the body as EITHER example (a JSON sample, preferred: the server infers the schema and returns inferenceWarnings) OR schema (a MockSchema). A 204 case takes neither. Consumers pick a case with the X-Mock-Case: <name> or X-Mock-Status: <code> request header; without one they get the default case. isDefault: true makes this the default.',
  input: caseCreate.extend({ routeId: Id, example: Example.optional() }).superRefine(exampleRules),
  annotations: WRITE,
  endpoints: ['cases.create', 'schema.infer'],
  async run({ routeId, example, ...body }, ctx) {
    const inferred = await schemaFromExample(example, ctx)
    const created = (await ctx.client.call('cases.create', {
      params: { routeId },
      body: inferred ? { ...body, schema: inferred.schema } : body,
    })) as ResponseCase
    return inferred ? { ...created, inferenceWarnings: inferred.warnings } : created
  },
})

export const updateCase = defineTool({
  name: 'update_case',
  title: 'Update a case',
  description:
    'Change a case. Give EITHER example (a JSON sample; the schema is inferred and inferenceWarnings returned) OR schema; both replace the body wholesale, as headers do. Use set_default_case to change the default.',
  input: caseUpdate.extend({ caseId: Id, example: Example.optional() }).superRefine(exampleRules),
  annotations: WRITE,
  endpoints: ['cases.update', 'schema.infer'],
  async run({ caseId, example, ...body }, ctx) {
    const inferred = await schemaFromExample(example, ctx)
    const updated = (await ctx.client.call('cases.update', {
      params: { caseId },
      body: inferred ? { ...body, schema: inferred.schema } : body,
    })) as ResponseCase
    return inferred ? { ...updated, inferenceWarnings: inferred.warnings } : updated
  },
})

export const setDefaultCase = defineTool({
  name: 'set_default_case',
  title: 'Set the default case',
  description:
    "Make this case its route's default: what a consumer gets without an X-Mock-Case or X-Mock-Status header. Safe to repeat.",
  input: z.strictObject({ caseId: Id }),
  annotations: { ...WRITE, idempotentHint: true },
  endpoints: ['cases.setDefault'],
  async run({ caseId }, ctx) {
    return ctx.client.call('cases.setDefault', { params: { caseId } })
  },
})

export const deleteCase = defineTool({
  name: 'delete_case',
  title: 'Delete a case',
  description:
    "Delete a case from the draft. The route's default case can't be deleted (409 case_is_default): make another case the default with set_default_case first, then delete this one.",
  input: z.strictObject({ caseId: Id }),
  annotations: DESTRUCTIVE,
  endpoints: ['cases.delete'],
  async run({ caseId }, ctx) {
    await ctx.client.call('cases.delete', { params: { caseId } })
    return { deleted: true, caseId }
  },
})

// ---------- 6.4 Schemas and presets ----------

export const inferSchema = defineTool({
  name: 'infer_schema',
  title: 'Infer a schema',
  description:
    'Turn a JSON sample into a MockSchema, with warnings about anything guessed. Saves nothing: create_case and update_case take an example directly.',
  input: z.strictObject({ sample: JsonValue }),
  annotations: READ,
  endpoints: ['schema.infer'],
  async run(input, ctx) {
    return ctx.client.call('schema.infer', { body: input })
  },
})

export const previewSchema = defineTool({
  name: 'preview_schema',
  title: 'Preview a schema',
  description:
    "Generate the JSON body an unsaved MockSchema produces. With project, applies that project's settings, components and enabled presets, as a published version would. Saves nothing.",
  input: z.strictObject({
    project: ProjectRef.optional(),
    schema: endpoints.schema.preview.body.shape.schema,
  }),
  annotations: READ,
  endpoints: ['projects.get', 'projects.getBySlug', 'presets.list', 'schema.preview'],
  async run({ project, schema }, ctx) {
    const found = project
      ? ((UUID.test(project)
          ? await ctx.client.call('projects.get', { params: { projectId: project } })
          : await ctx.client.call('projects.getBySlug', { params: { slug: project } })) as Project)
      : null
    return { body: await preview(schema, found, ctx) }
  },
})

export const previewCase = defineTool({
  name: 'preview_case',
  title: 'Preview a case',
  description:
    "Exactly what a saved case would return once published and deployed: { statusCode, headers, body }, using the project's settings, components and enabled presets. body is the parsed JSON, or null for a 204. Use this to check drafts; call_mock only reaches the deployed version.",
  input: z.strictObject({ caseId: Id }),
  annotations: READ,
  endpoints: ['cases.get', 'routes.get', 'projects.get', 'presets.list', 'schema.preview'],
  async run({ caseId }, ctx) {
    const found = (await ctx.client.call('cases.get', { params: { caseId } })) as ResponseCase
    const route = (await ctx.client.call('routes.get', {
      params: { routeId: found.routeId },
    })) as Route
    const project = (await ctx.client.call('projects.get', {
      params: { projectId: route.projectId },
    })) as Project
    // The data plane sends the case's own headers, and JSON unless one of them names another type.
    const headers: Record<string, string> = { ...found.headers }
    if (found.statusCode === 204) return { statusCode: 204, headers, body: null }
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json; charset=utf-8'
    }
    return {
      statusCode: found.statusCode,
      headers,
      body: await preview(found.schema, project, ctx),
    }
  },
})

export const createPreset = defineTool({
  name: 'create_preset',
  title: 'Create a preset',
  description:
    'A named list of rules that give generated values a domain look (Indian names, INR amounts, …). Read mockbench://docs/presets for the rule format. Higher priority wins when two presets match one field.',
  input: endpoints.presets.create.body.extend({ project: ProjectRef }),
  annotations: WRITE,
  endpoints: ['presets.create'],
  async run({ project, ...body }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('presets.create', { params: { projectId }, body })
  },
})

export const updatePreset = defineTool({
  name: 'update_preset',
  title: 'Update a preset',
  description:
    "Change a preset's name, rules (replaced whole), isEnabled or priority. A disabled preset is ignored by previews and by the next publish.",
  input: endpoints.presets.update.body.extend({ presetId: Id }),
  annotations: WRITE,
  endpoints: ['presets.update'],
  async run({ presetId, ...body }, ctx) {
    return ctx.client.call('presets.update', { params: { presetId }, body })
  },
})

export const deletePreset = defineTool({
  name: 'delete_preset',
  title: 'Delete a preset',
  description:
    'Delete a preset. Published versions keep the values it produced. To stop using one for a while, update_preset with isEnabled: false instead.',
  input: z.strictObject({ presetId: Id }),
  annotations: DESTRUCTIVE,
  endpoints: ['presets.delete'],
  async run({ presetId }, ctx) {
    await ctx.client.call('presets.delete', { params: { presetId } })
    return { deleted: true, presetId }
  },
})

export const authoringTools = [
  createProject,
  updateProject,
  importProject,
  createWorkspace,
  createRoute,
  updateRoute,
  duplicateRoute,
  deleteRoute,
  createCase,
  updateCase,
  setDefaultCase,
  deleteCase,
  inferSchema,
  previewSchema,
  previewCase,
  createPreset,
  updatePreset,
  deletePreset,
] as const
