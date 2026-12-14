import { describe, expect, it } from 'vitest'

import { resolveReasoning } from './reasoning.js'

/**
 * Provider-side reasoning resolution (S-06 R20; card C17 item 4): the stored
 * per-session/per-model effort — whatever object eventually carries it —
 * resolves to the exact `reasoning` field spread into the `ChatRequest`. The
 * request assembly itself lives in `turn/round.ts` (not this card's area);
 * this function is the piece that wiring calls.
 */
describe('resolveReasoning (R20 provider-side resolution)', () => {
  it('unset effort (null/undefined) resolves to no request field', () => {
    expect(resolveReasoning(null)).toEqual({})
    expect(resolveReasoning(undefined)).toEqual({})
  })

  it('a stored effort resolves to the protocol reasoning field', () => {
    expect(resolveReasoning('medium')).toEqual({ reasoning: { effort: 'medium' } })
    expect(resolveReasoning('minimal')).toEqual({ reasoning: { effort: 'minimal' } })
    expect(resolveReasoning('low')).toEqual({ reasoning: { effort: 'low' } })
    expect(resolveReasoning('high')).toEqual({ reasoning: { effort: 'high' } })
  })

  it('the result spreads into a ChatRequest without disturbing other options', () => {
    const request = {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      temperature: 0.2,
      ...resolveReasoning('high'),
    }
    expect(request).toEqual({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      temperature: 0.2,
      reasoning: { effort: 'high' },
    })
  })
})
