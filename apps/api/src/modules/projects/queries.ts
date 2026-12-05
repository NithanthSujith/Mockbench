// Read model for the Project resource (API-CONTRACT 2): one SQL statement per read, with the route and
// case counts and the active version computed in the same query (no N+1), plus opaque cursors.
import type { Project } from '@mockbench/api-contract'
import { DEFAULT_PROJECT_SETTINGS } from '@mockbench/api-contract'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { deployments, projects, responseCases, routes, versions } from '../../db/schema'
import { cursorTs, decodeCursor, keysetAfter, pageOf } from '../../http/cursor'

/** What one project read selects. Counts and the active version are scalar subqueries / a join. */
const view = {
  id: projects.id,
  workspaceId: projects.workspaceId,
  name: projects.name,
  slug: projects.slug,
  description: projects.description,
  settings: projects.settings,
  components: projects.components,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
  activeVersionId: versions.id,
  activeVersionLabel: versions.label,
  // When the active version went live: its latest deployment, else the version's own creation time.
  deployedAt: sql<Date | string | null>`coalesce(
    (select max(${deployments.createdAt}) from ${deployments}
      where ${deployments.projectId} = ${projects.id} and ${deployments.versionId} = ${projects.activeVersionId}),
    ${versions.createdAt})`,
  routeCount: sql<number>`(select count(*)::int from ${routes} where ${routes.projectId} = ${projects.id})`,
  caseCount: sql<number>`(select count(*)::int from ${responseCases}
    inner join ${routes} on ${routes.id} = ${responseCases.routeId}
    where ${routes.projectId} = ${projects.id})`,
  cursorTs: cursorTs(projects.createdAt),
}

type Row = Awaited<ReturnType<typeof selectRows>>[number]

function selectRows(db: Db, where: SQL | undefined, limit?: number) {
  const q = db
    .select(view)
    .from(projects)
    .leftJoin(versions, eq(versions.id, projects.activeVersionId))
    .where(where)
    .orderBy(asc(projects.createdAt), asc(projects.id))
  return limit === undefined ? q : q.limit(limit)
}

const iso = (value: Date | string): string => new Date(value).toISOString()

export function toProject(row: Row): Project {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    slug: row.slug,
    description: row.description,
    settings: { ...DEFAULT_PROJECT_SETTINGS, ...(row.settings as Partial<Project['settings']>) },
    components: row.components as Project['components'],
    activeVersion:
      row.activeVersionId && row.activeVersionLabel && row.deployedAt
        ? {
            id: row.activeVersionId,
            label: row.activeVersionLabel,
            deployedAt: iso(row.deployedAt),
          }
        : null,
    routeCount: row.routeCount,
    caseCount: row.caseCount,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  }
}

/** One project by id, in the Project response shape. */
export async function findProjectById(db: Db, id: string): Promise<Project | null> {
  const [row] = await selectRows(db, eq(projects.id, id), 1)
  return row ? toProject(row) : null
}

/** Same as `findProjectById` but for the by-slug lookup. */
export async function findProjectBySlug(db: Db, slug: string): Promise<Project | null> {
  const [row] = await selectRows(db, eq(projects.slug, slug), 1)
  return row ? toProject(row) : null
}

/** A workspace's projects, oldest first, keyset-paginated on (created_at, id). */
export async function listProjects(
  db: Db,
  workspaceId: string,
  limit: number,
  cursor: string | undefined,
): Promise<{ items: Project[]; nextCursor: string | null }> {
  const after = cursor ? decodeCursor(cursor) : undefined
  const keyset = keysetAfter(projects.createdAt, projects.id, after, 'asc')
  const rows = await selectRows(db, and(eq(projects.workspaceId, workspaceId), keyset), limit + 1)
  const { page, nextCursor } = pageOf(rows, limit)
  return { items: page.map(toProject), nextCursor }
}
