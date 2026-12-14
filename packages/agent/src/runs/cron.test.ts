import { describe, expect, it } from 'vitest'

import { nextCronFire, parseCron } from './cron.js'

// S-11 定时任务 (card R2.9): the hand-written five-field cron parser and the
// "next fire" calculator (spec 校验表 cron row + 「下次触发」 cron rule, E2,
// E12, E13). Local timezone, POSIX day-of-month/day-of-week union semantics,
// forward scan bounded at 366 days.

/** Epoch ms of a local wall-clock time (the spec computes in local time). */
function local(year: number, month: number, day: number, hour: number, minute: number): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime()
}

describe('parseCron', () => {
  it('E2 shape: accepts a plain five-field expression', () => {
    const parsed = parseCron('30 9 * * *')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.fields.minutes).toEqual([30])
      expect(parsed.fields.hours).toEqual([9])
      expect(parsed.fields.daysOfMonthRestricted).toBe(false)
      expect(parsed.fields.months).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
      expect(parsed.fields.daysOfWeekRestricted).toBe(false)
    }
  })

  it('E12: lists every bad segment, not only the first', () => {
    const parsed = parseCron('61 25 * * *')
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.problems).toHaveLength(2)
      expect(parsed.problems[0]?.field).toBe(0)
      expect(parsed.problems[1]?.field).toBe(1)
    }
  })

  it('E13: a wrong field count is one problem naming the required 5', () => {
    const parsed = parseCron('* * * *')
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) {
      expect(parsed.problems.length).toBeGreaterThanOrEqual(1)
      expect(/5/.test(parsed.problems[0]?.message ?? '')).toBe(true)
    }
  })

  it('supports ranges, steps and comma lists', () => {
    const parsed = parseCron('0,15,30,45 9-17/2 * 3,4 1-5')
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.fields.minutes).toEqual([0, 15, 30, 45])
      expect(parsed.fields.hours).toEqual([9, 11, 13, 15, 17])
      expect(parsed.fields.months).toEqual([3, 4])
      expect(parsed.fields.daysOfWeek).toEqual([1, 2, 3, 4, 5])
    }
  })

  it('rejects out-of-range, inverted, zero-step and non-numeric atoms with the field index', () => {
    for (const [expr, field] of [
      ['60 9 * * *', 0],
      ['* 24 * * *', 1],
      ['* * 0 * *', 2],
      ['* * * 0 *', 3],
      ['* * * * 7', 4],
      ['5-3 * * * *', 0],
      ['*/0 * * * *', 0],
      ['a * * * *', 0],
      ['jan * * * *', 0],
      ['1/2 * * * *', 0],
      ['*,5 * * * *', 0],
      ['1,,2 * * * *', 0],
      ['@daily', 5],
      ['* * * * * *', 5],
    ] as const) {
      const parsed = parseCron(expr)
      expect(parsed.ok, expr).toBe(false)
      if (!parsed.ok) expect(parsed.problems[0]?.field, expr).toBe(field)
    }
  })
})

describe('nextCronFire', () => {
  it('E2: crosses to tomorrow when today\u2019s match already passed', () => {
    const parsed = parseCron('30 9 * * *')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 3, 10, 0))).toBe(local(2026, 12, 4, 9, 30))
  })

  it('returns the same-day match when it is still ahead', () => {
    const parsed = parseCron('30 9 * * *')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 3, 8, 0))).toBe(local(2026, 12, 3, 9, 30))
  })

  it('is strictly after the given moment (equal minute does not fire)', () => {
    const parsed = parseCron('0 10 * * *')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 3, 10, 0))).toBe(local(2026, 12, 4, 10, 0))
  })

  it('restricted day-of-month alone matches by date', () => {
    const parsed = parseCron('0 12 13 * *')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 1, 0, 0))).toBe(local(2026, 12, 13, 12, 0))
  })

  it('restricted day-of-week alone matches by weekday', () => {
    const parsed = parseCron('0 12 * * 5')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 1, 0, 0))).toBe(local(2026, 12, 4, 12, 0))
  })

  it('both day fields restricted: POSIX union (either match fires)', () => {
    const parsed = parseCron('0 12 13 * 5') // 13th OR Friday
    if (!parsed.ok) throw new Error('parse failed')
    // Dec 4 2026 is a Friday, the first union match after Dec 1.
    expect(nextCronFire(parsed.fields, local(2026, 12, 1, 0, 0))).toBe(local(2026, 12, 4, 12, 0))
    // Dec 13 2026 is a Sunday 13th — the dom branch fires on a non-Friday.
    expect(nextCronFire(parsed.fields, local(2026, 12, 12, 23, 0))).toBe(local(2026, 12, 13, 12, 0))
    // After it, the next Friday is Dec 18.
    expect(nextCronFire(parsed.fields, local(2026, 12, 13, 13, 0))).toBe(local(2026, 12, 18, 12, 0))
    // Saturday Dec 12 (neither 13th nor Friday) is skipped.
    expect(nextCronFire(parsed.fields, local(2026, 12, 11, 13, 0))).toBe(local(2026, 12, 13, 12, 0))
  })

  it('crosses the year boundary within the 366-day scan', () => {
    const parsed = parseCron('0 0 1 1 *')
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 31, 12, 0))).toBe(local(2027, 1, 1, 0, 0))
  })

  it('answers null when no day can ever match (impossible date)', () => {
    const parsed = parseCron('0 0 31 2 *') // February 31st
    if (!parsed.ok) throw new Error('parse failed')
    expect(nextCronFire(parsed.fields, local(2026, 12, 3, 0, 0))).toBeNull()
  })
})
