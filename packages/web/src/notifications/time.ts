// Relative timestamps for the notification list (card F1.6, design
// notifications-light.png): 刚刚 / N 分钟前 for fresh rows, the wall clock
// for earlier today, 昨天 for the previous day, otherwise the calendar
// date. The textual buckets go through the i18n layer via the labels
// object; clock/calendar rendering is left to Intl (formats, not copy).
export interface RelativeTimeLabels {
  justNow: string
  minutesAgo(n: number): string
  yesterday: string
}

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/**
 * Human timestamp of `iso` measured against `now`. An unparseable input
 * falls back to the raw string so the row never renders empty.
 */
export function formatRelativeTime(iso: string, now: Date, labels: RelativeTimeLabels): string {
  const then = new Date(iso)
  const time = then.getTime()
  if (Number.isNaN(time)) return iso

  const diff = now.getTime() - time
  if (diff < MINUTE_MS) return labels.justNow
  if (diff < HOUR_MS) return labels.minutesAgo(Math.floor(diff / MINUTE_MS))
  if (sameLocalDay(then, now)) {
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(then)
  }
  if (diff < 2 * DAY_MS && sameLocalDay(new Date(now.getTime() - DAY_MS), then)) return labels.yesterday
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(then)
}
