// Unit coverage for the settled-duration helpers of grouping.ts (card
// F2.3: the status line prefers the view's own durations over the
// client-side wall clock). The former groupParts/firstLine coverage moved
// with those helpers: turnGroups.test.ts and thinkingPreview.test.ts.
import { describe, expect, it } from 'vitest'
import type { MessagePart } from '@infinia/v2-client'

import { messageTotalMs, settledMsOf } from './grouping.js'

function part(overrides: Partial<MessagePart> = {}): MessagePart {
  return { messageId: 'm_1', part: 'text', text: '', done: true, ...overrides }
}

describe('settledMsOf', () => {
  it('prefers the payload durationMs of message.completed', () => {
    expect(
      settledMsOf(part({ durationMs: 4000, startedAt: '2026-12-01T08:00:00Z', endedAt: '2026-12-01T08:00:05Z' })),
    ).toBe(4000)
  })

  it('falls back to the startedAt/endedAt envelope timestamps', () => {
    expect(settledMsOf(part({ startedAt: '2026-12-01T08:00:00Z', endedAt: '2026-12-01T08:00:03Z' }))).toBe(3000)
  })

  it('is undefined while the part is open or carries no timestamps', () => {
    expect(settledMsOf(part({ done: false, startedAt: '2026-12-01T08:00:00Z' }))).toBeUndefined()
    expect(settledMsOf({ messageId: 'm_1', part: 'text', text: '', done: true })).toBeUndefined()
  })
})

describe('messageTotalMs', () => {
  it('sums the settled durations of back-to-back parts', () => {
    expect(
      messageTotalMs([
        part({ part: 'reasoning', durationMs: 4000 }),
        part({ durationMs: 6000 }),
      ]),
    ).toBe(10000)
  })

  it('is undefined until every part is settled', () => {
    expect(messageTotalMs([part({ durationMs: 4000 }), part({ done: false })])).toBeUndefined()
  })

  it('is undefined for an empty part list', () => {
    expect(messageTotalMs([])).toBeUndefined()
  })
})
