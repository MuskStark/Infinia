// Relative-time buckets (card F1.6): fresh rows are relative, older rows
// fall back to the clock and the calendar, all measured against a fixed
// `now` so the buckets are exact.
import { describe, expect, it } from 'vitest'

import { formatRelativeTime } from './time.js'

const NOW = new Date('2026-12-02T12:00:00.000Z')
const LABELS = {
  justNow: '刚刚',
  minutesAgo: (n: number) => `${n} 分钟前`,
  yesterday: '昨天',
}

function minutesAgo(n: number): string {
  return new Date(NOW.getTime() - n * 60_000).toISOString()
}

describe('formatRelativeTime', () => {
  it('reports sub-minute ages as just now', () => {
    expect(formatRelativeTime(minutesAgo(0.2), NOW, LABELS)).toBe('刚刚')
  })

  it('reports minute ages through the interpolated label', () => {
    expect(formatRelativeTime(minutesAgo(5), NOW, LABELS)).toBe('5 分钟前')
    expect(formatRelativeTime(minutesAgo(59), NOW, LABELS)).toBe('59 分钟前')
  })

  it('renders earlier-today rows as clock time', () => {
    // 90 minutes before noon UTC is still the same UTC day; the bucket is
    // the locale clock, so only assert it is not a relative label.
    const rendered = formatRelativeTime(minutesAgo(90), NOW, LABELS)
    expect(rendered === '刚刚' || rendered.startsWith('分钟') || rendered.includes('分钟前')).toBe(false)
    expect(rendered.length).toBeGreaterThan(0)
  })

  it('reports the previous local day as yesterday', () => {
    // Local-day arithmetic (yesterday noon) keeps the bucket exact in any
    // machine timezone.
    const yesterdayNoon = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - 1, 12)
    expect(formatRelativeTime(yesterdayNoon.toISOString(), NOW, LABELS)).toBe('昨天')
  })

  it('renders older rows as calendar dates', () => {
    const rendered = formatRelativeTime('2026-11-20T09:00:00.000Z', NOW, LABELS)
    expect(rendered).not.toBe('昨天')
    expect(rendered).not.toBe('刚刚')
    expect(rendered.length).toBeGreaterThan(0)
  })

  it('falls back to the raw string for unparseable input', () => {
    expect(formatRelativeTime('not-a-date', NOW, LABELS)).toBe('not-a-date')
  })
})
