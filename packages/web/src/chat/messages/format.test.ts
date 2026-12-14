// Card U9 / specs/web R95: the footer meta formatters — the MM/DD HH:mm
// stamp, the compact token count (k below a万, 万 above) and the frame's
// settled stamp read from the last part's timestamps. Card U-C adds the
// settled speed (Cherry's getMessageModelTokensPerSecond) and its formatter.
import { describe, expect, it } from 'vitest'

import { formatSpeed, formatStamp, formatTokens, settledStampOf, tokensPerSecondOf } from './format.js'

describe('formatStamp', () => {
  it('formats MM/DD HH:mm in the local zone', () => {
    // Fixed-offset construction keeps the expectation timezone-independent.
    const iso = new Date(2026, 11, 5, 9, 30).toISOString()
    expect(formatStamp(iso)).toBe('12/05 09:30')
  })

  it('returns undefined for unparseable or missing input', () => {
    expect(formatStamp(undefined)).toBeUndefined()
    expect(formatStamp('not-a-date')).toBeUndefined()
  })
})

describe('formatTokens', () => {
  it('renders small counts verbatim and larger ones compactly', () => {
    expect(formatTokens(20)).toBe('20 Tokens')
    expect(formatTokens(1200)).toBe('1.2k Tokens')
    expect(formatTokens(1000)).toBe('1k Tokens')
    expect(formatTokens(12000)).toBe('1.2万 Tokens')
    expect(formatTokens(450000)).toBe('45万 Tokens')
  })
})

describe('settledStampOf', () => {
  it('reads the last part with a timestamp, endedAt before startedAt', () => {
    const parts = [
      { messageId: 'm1', part: 'text', text: '', done: true, startedAt: '2026-12-05T01:30:00Z' },
      { messageId: 'm2', part: 'text', text: '', done: true, startedAt: '2026-12-05T01:31:00Z', endedAt: '2026-12-05T01:32:00Z' },
    ] as const
    const stamp = settledStampOf(parts)
    expect(stamp).toBe(formatStamp('2026-12-05T01:32:00Z'))
  })

  it('returns undefined when no part carries a timestamp', () => {
    expect(settledStampOf([{ messageId: 'm1', part: 'text', text: '', done: true } as never])).toBeUndefined()
    expect(settledStampOf([])).toBeUndefined()
  })
})

// Card U-C: the settled meta line's throughput (Cherry
// getMessageModelTokensPerSecond — output tokens over the generation
// duration, one decimal at most).
describe('tokensPerSecondOf / formatSpeed', () => {
  it('divides the token count by the seconds and formats one decimal at most', () => {
    expect(tokensPerSecondOf(20, 5000)).toBe(4)
    expect(formatSpeed(tokensPerSecondOf(20, 3000)!)).toBe('6.7')
    expect(formatSpeed(tokensPerSecondOf(1234, 2000)!)).toBe('617')
  })

  it('is undefined when either side is missing or zero', () => {
    expect(tokensPerSecondOf(0, 5000)).toBeUndefined()
    expect(tokensPerSecondOf(20, 0)).toBeUndefined()
    expect(tokensPerSecondOf(20, -1)).toBeUndefined()
  })
})
