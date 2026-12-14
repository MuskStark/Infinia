import type { ScheduleTrigger } from '@infinia/v2-protocol'

import { nextCronFire, parseCron } from './cron.js'

/**
 * The derived `nextFireAt` for each of the five trigger rules (S-11 「下次触
 * 发」, card R2.9), computed in the server's local timezone and returned as
 * epoch milliseconds, or null when the rule can never fire again:
 *
 * - `interval`: base + intervalSeconds (the caller picks the base: createdAt,
 *   the previous beat, or the re-enable moment — R3).
 * - `cron`: the first local minute matching the expression strictly after the
 *   base (E2).
 * - `daily`: today's HH:mm when still ahead, otherwise tomorrow's (local).
 * - `weekly`: the next matching weekday at HH:mm, today included when ahead
 *   (E3).
 * - `once`: always `at`; the caller decides expiry (R8).
 */
export function nextFireAt(trigger: ScheduleTrigger, afterMs: number): number | null {
  switch (trigger.kind) {
    case 'interval':
      return afterMs + trigger.intervalSeconds * 1000
    case 'cron': {
      const parsed = parseCron(trigger.cronExpr)
      return parsed.ok ? nextCronFire(parsed.fields, afterMs) : null
    }
    case 'daily':
      return nextDailyFire(trigger.time, afterMs)
    case 'weekly':
      return nextWeeklyFire(trigger.time, trigger.weekday, afterMs)
    case 'once': {
      const at = Date.parse(trigger.at)
      return Number.isNaN(at) ? null : at
    }
  }
}

/** `HH:mm` → {hour, minute}; callers validate the shape before calling. */
function parseTime(time: string): { hour: number; minute: number } {
  const parts = time.split(':')
  return { hour: Number(parts[0] ?? '0'), minute: Number(parts[1] ?? '0') }
}

function atLocalTime(base: Date, hour: number, minute: number): number {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0).getTime()
}

/** Today HH:mm when strictly after `afterMs`, otherwise tomorrow HH:mm. */
function nextDailyFire(time: string, afterMs: number): number | null {
  const { hour, minute } = parseTime(time)
  const base = new Date(afterMs)
  const today = atLocalTime(base, hour, minute)
  if (today > afterMs) return today
  const tomorrow = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1)
  return atLocalTime(tomorrow, hour, minute)
}

/** The next date whose local weekday matches, today included when ahead. */
function nextWeeklyFire(time: string, weekday: number, afterMs: number): number | null {
  const { hour, minute } = parseTime(time)
  const base = new Date(afterMs)
  const cursor = new Date(base.getFullYear(), base.getMonth(), base.getDate())
  for (let scanned = 0; scanned < 8; scanned += 1) {
    if (cursor.getDay() === weekday) {
      const candidate = atLocalTime(cursor, hour, minute)
      if (candidate > afterMs) return candidate
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return null
}
