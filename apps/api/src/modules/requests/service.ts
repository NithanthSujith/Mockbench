// RUN-08: the request-log read side (API-CONTRACT 3.10). Reads `request_logs` only; never imports
// the data plane (the writer lives in modules/dataplane).
import type { RequestLogEntry } from '@mockbench/api-contract'
import { and, desc, eq, gte, ilike, isNotNull, isNull, lt } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { requestLogs, versions } from '../../db/schema'
import { cursorTs, decodeCursor, keysetAfter, pageOf } from '../../http/cursor'

export interface LogFilters {
  status?: string
  method?: string
  path?: string
  since?: string
  mockError?: 'true' | 'false'
}

const view = {
  id: requestLogs.id,
  projectId: requestLogs.projectId,
  createdAt: requestLogs.createdAt,
  method: requestLogs.method,
  path: requestLogs.path,
  query: requestLogs.query,
  statusCode: requestLogs.statusCode,
  durationMs: requestLogs.durationMs,
  routePattern: requestLogs.routePattern,
  caseName: requestLogs.caseName,
  versionId: requestLogs.versionId,
  versionLabel: versions.label,
  mockError: requestLogs.mockError,
  requestHeaders: requestLogs.requestHeaders,
  ip: requestLogs.ip,
  cursorTs: cursorTs(requestLogs.createdAt),
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`)

function statusCondition(status: string): SQL {
  if (status.toLowerCase().endsWith('xx')) {
    const lo = Number(status[0]) * 100
    return and(gte(requestLogs.statusCode, lo), lt(requestLogs.statusCode, lo + 100))!
  }
  return eq(requestLogs.statusCode, Number(status))
}

/** A project's request log, newest first, keyset-paginated on (created_at, id) descending. */
export async function listRequests(
  db: Db,
  projectId: string,
  filters: LogFilters,
  limit: number,
  cursor: string | undefined,
): Promise<{ items: RequestLogEntry[]; nextCursor: string | null }> {
  const after = cursor ? decodeCursor(cursor) : undefined
  const conditions: (SQL | undefined)[] = [eq(requestLogs.projectId, projectId)]
  if (filters.status) conditions.push(statusCondition(filters.status))
  if (filters.method) conditions.push(eq(requestLogs.method, filters.method.toUpperCase()))
  if (filters.path) conditions.push(ilike(requestLogs.path, `%${escapeLike(filters.path)}%`))
  if (filters.since) conditions.push(gte(requestLogs.createdAt, new Date(filters.since)))
  if (filters.mockError === 'true') conditions.push(isNotNull(requestLogs.mockError))
  if (filters.mockError === 'false') conditions.push(isNull(requestLogs.mockError))
  conditions.push(keysetAfter(requestLogs.createdAt, requestLogs.id, after, 'desc'))
  const rows = await db
    .select(view)
    .from(requestLogs)
    .leftJoin(versions, eq(versions.id, requestLogs.versionId))
    .where(and(...conditions))
    .orderBy(desc(requestLogs.createdAt), desc(requestLogs.id))
    .limit(limit + 1)
  const { page, nextCursor } = pageOf(rows, limit)
  return {
    items: page.map((row) => {
      const { cursorTs, ...r } = row
      void cursorTs // only used to build the cursor
      return {
        ...r,
        createdAt: new Date(r.createdAt).toISOString(),
        query: r.query as RequestLogEntry['query'],
        requestHeaders: r.requestHeaders as RequestLogEntry['requestHeaders'],
      }
    }),
    nextCursor,
  }
}
