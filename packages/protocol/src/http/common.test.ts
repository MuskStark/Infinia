import { describe, expect, it } from 'vitest'

import { ErrorEnvelopeSchema, ListEnvelopeSchema, type ListEnvelope } from './common.js'
import { z } from 'zod'

// S-15 全局约定: collections answer `{items, nextCursor}`, failures answer the
// error envelope. Both envelopes are the only shapes shared by every route.

describe('ListEnvelopeSchema', () => {
  const NumberList = ListEnvelopeSchema(z.number())

  it('accepts items with a cursor string', () => {
    const parsed = NumberList.safeParse({ items: [1, 2], nextCursor: 'opaque' })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.items).toEqual([1, 2])
  })

  it('accepts `nextCursor: null` as end of list (R5)', () => {
    expect(NumberList.safeParse({ items: [], nextCursor: null }).success).toBe(true)
  })

  it('rejects a missing cursor and non-array items', () => {
    expect(NumberList.safeParse({ items: [1] }).success).toBe(false)
    expect(NumberList.safeParse({ items: 'no', nextCursor: null }).success).toBe(false)
  })

  it('keeps the decoded element type', () => {
    const parsed = NumberList.safeParse({ items: [3], nextCursor: null })
    if (parsed.success) {
      const envelope: ListEnvelope<number> = parsed.data
      expect(envelope.items[0]).toBe(3)
    }
  })
})

describe('ErrorEnvelopeSchema', () => {
  it('accepts the E5 failure body with `details.path`', () => {
    const parsed = ErrorEnvelopeSchema.safeParse({
      error: {
        code: 'FORBIDDEN_SANDBOX_ESCALATION',
        message: 'confirm required',
        details: { path: 'confirm' },
      },
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.error.code).toBe('FORBIDDEN_SANDBOX_ESCALATION')
  })

  it('accepts an envelope without details (E16)', () => {
    expect(
      ErrorEnvelopeSchema.safeParse({ error: { code: 'UNAUTHORIZED', message: 'no token' } })
        .success,
    ).toBe(true)
  })

  it('rejects bodies without the error wrapper', () => {
    expect(ErrorEnvelopeSchema.safeParse({ code: 'X', message: 'y' }).success).toBe(false)
    expect(ErrorEnvelopeSchema.safeParse({ error: {} }).success).toBe(false)
  })
})
