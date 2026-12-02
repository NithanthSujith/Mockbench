// Opaque keyset cursors shared by every paginated list: a base64url JSON pair of the
// row's full-precision creation time and its id. Anything we did not issue is `400 invalid_cursor`.
import { and, eq, gt, lt, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { HttpError } from './errors'

interface Cursor {
  /** Microsecond-precision UTC creation time, as produced by `cursorTs`. */
  t: string
  /** The row's id, the tiebreaker within one timestamp. */
  i: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/

/** Full-precision (microsecond) creation time for a select; JS Dates would truncate to ms. */
export function cursorTs(column: AnyPgColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

export function encodeCursor(row: { cursorTs: string; id: string }): string {
  const c: Cursor = { t: row.cursorTs, i: row.id }
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url')
}

export function decodeCursor(raw: string): Cursor {
  const bad = () => new HttpError(400, 'invalid_cursor', 'The cursor is not valid.')
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw bad()
  }
  const c = parsed as Partial<Cursor> | null
  if (
    !c ||
    typeof c !== 'object' ||
    typeof c.t !== 'string' ||
    typeof c.i !== 'string' ||
    !CURSOR_TS.test(c.t) ||
    !UUID.test(c.i)
  ) {
    throw bad()
  }
  return { t: c.t, i: c.i }
}

/**
 * The keyset condition for rows strictly after `after` in (createdAt, id) order: ascending for
 * oldest-first lists, descending for newest-first. Undefined on the first page.
 */
export function keysetAfter(
  createdAt: AnyPgColumn,
  id: AnyPgColumn,
  after: Cursor | undefined,
  order: 'asc' | 'desc',
): SQL | undefined {
  if (!after) return undefined
  const past = order === 'asc' ? gt : lt
  const ts = sql`${after.t}::timestamptz`
  return or(past(createdAt, ts), and(eq(createdAt, ts), past(id, after.i)))
}

/** Splits a `limit + 1` fetch into the page and the cursor for the next one (null on the last page). */
export function pageOf<R extends { cursorTs: string; id: string }>(
  rows: R[],
  limit: number,
): { page: R[]; nextCursor: string | null } {
  const page = rows.slice(0, limit)
  const last = page[page.length - 1]
  return { page, nextCursor: rows.length > limit && last ? encodeCursor(last) : null }
}
