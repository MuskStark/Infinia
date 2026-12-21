import { describe, expect, it } from 'vitest'

import { EMAIL_COLUMN_MISSING_MESSAGE, mapHeaderColumns, requireEmailColumn } from './aliases.js'
import { ImportFileError } from './types.js'

/**
 * R12 header aliases: case-insensitive with collapsed whitespace, first
 * matching cell wins per role, unknown columns silently dropped, and a
 * header without an email column aborts with `EMAIL_COLUMN_MISSING`.
 */

describe('mapHeaderColumns (R12)', () => {
  it('maps the English aliases case-insensitively', () => {
    expect(mapHeaderColumns(['E-mail', 'Name', 'Tags', 'Notes'])).toEqual(
      new Map([
        ['email', 0],
        ['nickname', 1],
        ['tags', 2],
        ['notes', 3],
      ]),
    )
  })

  it('maps the Chinese aliases', () => {
    expect(mapHeaderColumns(['邮箱', '姓名', '标签'])).toEqual(
      new Map([
        ['email', 0],
        ['nickname', 1],
        ['tags', 2],
      ]),
    )
    expect(mapHeaderColumns(['Mail', 'Full Name', 'Remark', 'Groups'])).toEqual(
      new Map([
        ['email', 0],
        ['nickname', 1],
        ['notes', 2],
        ['tags', 3],
      ]),
    )
  })

  it('keeps the first matching cell per role and drops unknown columns', () => {
    expect(mapHeaderColumns(['name', 'nickname', 'junk', 'address'])).toEqual(
      new Map([
        ['nickname', 0],
        ['email', 3],
      ]),
    )
  })

  it('collapses inner whitespace in multi-word aliases', () => {
    expect(mapHeaderColumns(['Display   name'])).toEqual(new Map([['nickname', 0]]))
  })

  it('answers null when no cell maps to a role', () => {
    expect(mapHeaderColumns(['col a', 'col b'])).toBeNull()
  })
})

describe('requireEmailColumn (R12, E11)', () => {
  it('passes a mapped email column through', () => {
    const mapped = new Map([['email', 1] as const])
    expect(requireEmailColumn(mapped)).toBe(mapped)
  })

  it('raises the single EMAIL_COLUMN_MISSING abort otherwise', () => {
    expect(() => requireEmailColumn(new Map([['nickname', 0] as const]))).toThrowError(ImportFileError)
    try {
      requireEmailColumn(null)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ImportFileError)
      expect((error as ImportFileError).code).toBe('EMAIL_COLUMN_MISSING')
      expect((error as ImportFileError).message).toBe(EMAIL_COLUMN_MISSING_MESSAGE)
    }
  })
})
