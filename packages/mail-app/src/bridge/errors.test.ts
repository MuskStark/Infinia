import { describe, expect, it } from 'vitest'

import { mapToolResult, parseErrorJson } from './result.js'

describe('the server error answer (specs/mail 接口: the excel error shape)', () => {
  it('reads the `<CODE>: <message>` text every built-in server answers with', () => {
    expect(parseErrorJson('ACCOUNT_NOT_FOUND: Email account not found: 7')).toEqual({
      code: 'ACCOUNT_NOT_FOUND',
      message: 'Email account not found: 7',
    })
    expect(mapToolResult({ isError: true, content: [{ type: 'text', text: 'TAG_EXISTS: Tag name already exists: Customer' }] })).toEqual({
      ok: false,
      code: 'TAG_EXISTS',
      message: 'Tag name already exists: Customer',
    })
  })

  it('still reads a JSON `{code, message}` block and keeps unknown text generic', () => {
    expect(parseErrorJson('{"code":"X","message":"why"}')).toEqual({ code: 'X', message: 'why' })
    expect(mapToolResult({ isError: true, content: [{ type: 'text', text: 'something odd' }] })).toEqual({ ok: false, code: 'UNKNOWN', message: '' })
  })
})
