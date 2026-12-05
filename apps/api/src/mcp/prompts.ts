// The two MCP prompts (MCP-05, AGENT-ACCESS §7.3). A prompt is a canned user message the client
// offers as a slash command; it only produces text, so it needs no loopback call and no scope. Both
// tell the agent to check drafts with preview_case and to ask before deploy_version.
import { z } from 'zod'

export interface PromptDef {
  name: string
  title: string
  description: string
  args: z.ZodRawShape
  text(args: Record<string, string | undefined>): string
}

const ERROR_CASES = `- 400 "Bad request" ({ "error": "bad_request", "message": "…" })
- 404 "Not found" (only when the path names a resource, e.g. /users/:id)
- 422 "Validation failed" (only for methods with a body: POST, PUT, PATCH), with a details array
- 500 "Server error"`

const RELEASE_RULES = `Check every case you create or change with preview_case before you publish.
Publishing (publish_version) is safe: it changes nothing anyone sees.
Never call deploy_version on your own initiative: tell me which version you would deploy, summarise diff_versions against the deployed one, and wait for my explicit go-ahead.`

export const scaffoldApi: PromptDef = {
  name: 'scaffold_api',
  title: 'Scaffold a mock API',
  description:
    'Plan and build a mock API from a description: routes, an OK case and the typical error cases from examples, a preview of each, then a publish. Asks before deploying.',
  args: {
    description: z.string().describe('What the API does: its resources and operations'),
    project: z
      .string()
      .optional()
      .describe('An existing project slug to add to; omit to create a new project'),
  },
  text({ description, project }) {
    const target = project
      ? `Add the routes to the existing project "${project}": start with get_project_overview and do not duplicate a route it already has.`
      : 'Create a new project for it with create_project (call whoami first to find the workspace), choosing a short lowercase slug.'
    return `Build a Mockbench mock API for this description:

${description ?? ''}

1. ${target}
2. Before creating anything, show me a plan: every route (method and path, with :params) and the cases each will get. Then carry it out.
3. For each route, create_route, then give its default "OK" case a realistic body with update_case and an example (a JSON sample, not a hand-written schema).
4. Add the typical error cases with create_case, each from an example:
${ERROR_CASES}
5. ${RELEASE_RULES}
6. Finish with publish_version and a short summary: routes, cases, and the new version's label.`
  },
}

export const addErrorCases: PromptDef = {
  name: 'add_error_cases',
  title: 'Add the standard error cases to a route',
  description:
    'Adds the standard error cases (400/404/422/500, as they apply) to one route, from examples, and previews each.',
  args: {
    routeId: z.string().describe('The route id (from get_project_overview or get_route)'),
  },
  text({ routeId }) {
    return `Add the standard error cases to the Mockbench route ${routeId ?? ''}.

1. Call get_route first: keep its existing cases, and skip any status code it already has.
2. Add each case that applies with create_case and an example (a JSON sample), named as below:
${ERROR_CASES}
3. Match the error body shape the route's existing cases or project components use, if there is one.
4. ${RELEASE_RULES}
5. Tell me what you added. Do not publish unless I ask.`
  },
}

export const prompts: readonly PromptDef[] = [scaffoldApi, addErrorCases]
