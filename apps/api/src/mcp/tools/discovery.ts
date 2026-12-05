// Discovery tools (MCP-02, AGENT-ACCESS §6.1): what exists, read-only. Each reaches the control plane
// only through the loopback client, so the caller's role and token scopes apply exactly as in REST.
import { Id, endpoints } from '@mockbench/api-contract'
import type { Deployment, Project, ResponseCase, Route } from '@mockbench/api-contract'
import { z } from 'zod'
import { UUID, defineTool } from '../tool'
import type { ToolContext } from '../tool'
import { mockBaseUrl } from './whoami'

const READ = { readOnlyHint: true, openWorldHint: false } as const

const ProjectRef = z.string().min(1).describe('The project slug (as in /mock/<slug>) or its id')

interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface ProjectOverview {
  project: Project
  /** Every route, each with its case summaries (name, status, default). */
  routes: Route[]
  /** The most recent deploy or rollback, or null if the project was never deployed. */
  latestDeployment: Deployment | null
  /** Where this project's deployed mocks answer: `<mockBaseUrl>/<route path>`. */
  mockBaseUrl: string | null
}

/**
 * The project, its routes with case summaries, its latest deployment and its mock URL, in at most
 * three loopback calls whatever the size of the project: the project (by slug or id), then routes and
 * deployments in parallel. Shared by `get_project_overview` and the `mockbench://projects/{slug}`
 * resource.
 */
export async function projectOverview(
  project: string,
  ctx: Pick<ToolContext, 'client' | 'config' | 'requestHost' | 'requestProtocol'>,
): Promise<ProjectOverview> {
  const found = (
    UUID.test(project)
      ? await ctx.client.call('projects.get', { params: { projectId: project } })
      : await ctx.client.call('projects.getBySlug', { params: { slug: project } })
  ) as Project
  const [routes, deployments] = await Promise.all([
    ctx.client.call('routes.list', { params: { projectId: found.id } }) as Promise<Page<Route>>,
    ctx.client.call('deployments.list', {
      params: { projectId: found.id },
      query: { limit: 1 },
    }) as Promise<Page<Deployment>>,
  ])
  const base = mockBaseUrl(ctx.config.hostname, ctx.requestHost, ctx.requestProtocol)
  return {
    project: found,
    routes: routes.items,
    latestDeployment: deployments.items[0] ?? null,
    mockBaseUrl: base ? `${base}/${found.slug}` : null,
  }
}

export const listWorkspaces = defineTool({
  name: 'list_workspaces',
  title: 'List workspaces',
  description:
    'The workspaces you belong to, each with your role (owner, editor or viewer). Pass workspaceId to fetch one.',
  input: z.strictObject({ workspaceId: Id.optional() }),
  annotations: READ,
  endpoints: ['workspaces.list', 'workspaces.get'],
  async run({ workspaceId }, ctx) {
    if (workspaceId) {
      return ctx.client.call('workspaces.get', { params: { workspaceId } })
    }
    return ctx.client.call('workspaces.list')
  },
})

export const listMembers = defineTool({
  name: 'list_members',
  title: 'List members',
  description: 'The members of a workspace, with their roles.',
  input: z.strictObject({ workspaceId: Id }),
  annotations: READ,
  endpoints: ['members.list'],
  async run({ workspaceId }, ctx) {
    return ctx.client.call('members.list', { params: { workspaceId } })
  },
})

export const listProjects = defineTool({
  name: 'list_projects',
  title: 'List projects',
  description:
    'The projects in a workspace, one page at a time. When nextCursor is not null, call again with it as cursor for the next page.',
  input: endpoints.projects.list.query,
  annotations: READ,
  endpoints: ['projects.list'],
  async run({ workspaceId, limit, cursor }, ctx) {
    return ctx.client.call('projects.list', { query: { workspaceId, limit, cursor } })
  },
})

export const getProjectOverview = defineTool({
  name: 'get_project_overview',
  title: 'Project overview',
  description:
    "Start here for a project. Returns the project (settings, components, the live version), every route with its case summaries, the latest deployment, and mockBaseUrl (call <mockBaseUrl><route path> to hit a deployed mock). Use get_route for a route's full cases and schemas.",
  input: z.strictObject({ project: ProjectRef }),
  annotations: READ,
  endpoints: ['projects.get', 'projects.getBySlug', 'routes.list', 'deployments.list'],
  async run({ project }, ctx) {
    return projectOverview(project, ctx)
  },
})

export const getRoute = defineTool({
  name: 'get_route',
  title: 'Get a route',
  description:
    'One route with all of its response cases in full: status code, headers, delay and MockSchema.',
  input: z.strictObject({ routeId: Id }),
  annotations: READ,
  endpoints: ['routes.get', 'cases.list'],
  async run({ routeId }, ctx) {
    const [route, cases] = await Promise.all([
      ctx.client.call('routes.get', { params: { routeId } }) as Promise<Route>,
      ctx.client.call('cases.list', { params: { routeId } }) as Promise<Page<ResponseCase>>,
    ])
    return { ...route, cases: cases.items }
  },
})

export const getCase = defineTool({
  name: 'get_case',
  title: 'Get a case',
  description: 'One response case in full, including its MockSchema.',
  input: z.strictObject({ caseId: Id }),
  annotations: READ,
  endpoints: ['cases.get'],
  async run({ caseId }, ctx) {
    return ctx.client.call('cases.get', { params: { caseId } })
  },
})

export const listPresets = defineTool({
  name: 'list_presets',
  title: 'List presets',
  description:
    "A project's presets: named rule lists that give generated values a domain look (see mockbench://docs/presets).",
  input: z.strictObject({ project: ProjectRef }),
  annotations: READ,
  endpoints: ['presets.list'],
  async run({ project }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('presets.list', { params: { projectId } })
  },
})

export const exportProject = defineTool({
  name: 'export_project',
  title: 'Export a project',
  description:
    "The project's draft as a .mockbench.json document: settings, components, routes, cases and presets. Large projects can exceed the output limit; use get_project_overview and get_route instead.",
  input: z.strictObject({ project: ProjectRef }),
  annotations: READ,
  endpoints: ['projects.export'],
  async run({ project }, ctx) {
    const projectId = await ctx.resolveProject(project)
    return ctx.client.call('projects.export', { params: { projectId } })
  },
})

export const discoveryTools = [
  listWorkspaces,
  listMembers,
  listProjects,
  getProjectOverview,
  getRoute,
  getCase,
  listPresets,
  exportProject,
] as const
