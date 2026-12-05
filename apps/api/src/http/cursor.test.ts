import { describe, expect, it } from 'vitest'
import { decodeCursor, encodeCursor, keysetAfter, pageOf } from './cursor'
import { HttpError } from './errors'
import { projects } from '../db/schema'

const row = { cursorTs: '2026-11-30T12:34:56.123456Z', id: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }

const expectInvalid = (raw: string) => {
  try {
    decodeCursor(raw)
    expect.unreachable('decodeCursor accepted a bad cursor')
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError)
    expect(err).toMatchObject({ status: 400, code: 'invalid_cursor' })
  }
}

describe('cursor', () => {
  it('round-trips a row it issued', () => {
    expect(decodeCursor(encodeCursor(row))).toEqual({ t: row.cursorTs, i: row.id })
  })

  it('rejects anything it did not issue with 400 invalid_cursor', () => {
    expectInvalid('not base64 json')
    expectInvalid(Buffer.from('null').toString('base64url'))
    expectInvalid(Buffer.from('[]').toString('base64url'))
    expectInvalid(Buffer.from(JSON.stringify({ t: row.cursorTs })).toString('base64url'))
    // millisecond precision is not what cursorTs produces
    expectInvalid(encodeCursor({ ...row, cursorTs: '2026-11-30T12:34:56.123Z' }))
    expectInvalid(encodeCursor({ ...row, id: 'not-a-uuid' }))
  })

  it('has no keyset condition on the first page', () => {
    expect(keysetAfter(projects.createdAt, projects.id, undefined, 'asc')).toBeUndefined()
    expect(
      keysetAfter(projects.createdAt, projects.id, { t: row.cursorTs, i: row.id }, 'desc'),
    ).toBeDefined()
  })

  it('pageOf returns a next cursor only when the fetch overflowed the limit', () => {
    const rows = [1, 2, 3].map((n) => ({ ...row, id: row.id.replace(/5b$/, `5${n}`) }))
    const full = pageOf(rows, 2)
    expect(full.page).toHaveLength(2)
    expect(full.nextCursor && decodeCursor(full.nextCursor).i).toBe(rows[1]!.id)
    expect(pageOf(rows, 3)).toEqual({ page: rows, nextCursor: null })
    expect(pageOf([], 3)).toEqual({ page: [], nextCursor: null })
  })
})
