/*
 * Schedule trigger summaries (S-18 R9) and next-fire formatting. The five
 * summary formats are: interval 「每 N 分钟」, cron 「cron <expr>」, daily
 * 「每天 HH:mm」, weekly 「每周<周几> HH:mm」, once 「<本地短时间> 执行一次」.
 * Local short times are today/tomorrow-relative; everything user-visible
 * comes from the i18n layer (t injected, never imported here).
 */
import type { Schedule, ScheduleTrigger } from '@infinia/v2-protocol'

export type Translate = (key: string, params?: Record<string, string>) => string

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** 「每 N 分钟」 (R9): whole minutes when even, otherwise one decimal. */
export function formatIntervalMinutes(intervalSeconds: number): string {
  const minutes = intervalSeconds / 60
  return Number.isInteger(minutes) ? String(minutes) : String(Math.round(minutes * 10) / 10)
}

/** Local short time: 今天/明天 keep it relative, older dates render as a short date. */
export function formatLocalShortTime(
  iso: string,
  t: Translate,
  language: string,
  now: Date = new Date(),
): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const dayDiff = Math.round((startOfDay(date) - startOfDay(now)) / 86400000)
  if (dayDiff === 0) return `${t('app.workflow.schedule.today')} ${time}`
  if (dayDiff === 1) return `${t('app.workflow.schedule.tomorrow')} ${time}`
  if (language.startsWith('zh')) return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`
  return `${EN_MONTHS[date.getMonth()] ?? ''} ${date.getDate()}, ${time}`
}

/** The one-line rule summary of a trigger (R9, five formats). */
export function triggerSummary(
  trigger: ScheduleTrigger,
  t: Translate,
  language: string,
  now: Date = new Date(),
): string {
  switch (trigger.kind) {
    case 'interval':
      return t('app.workflow.schedule.summary.interval', {
        minutes: formatIntervalMinutes(trigger.intervalSeconds),
      })
    case 'cron':
      return t('app.workflow.schedule.summary.cron', { expr: trigger.cronExpr })
    case 'daily':
      return t('app.workflow.schedule.summary.daily', { time: trigger.time })
    case 'weekly':
      return t('app.workflow.schedule.summary.weekly', {
        weekday: t(`app.workflow.schedule.weekday.${trigger.weekday}`),
        time: trigger.time,
      })
    case 'once':
      return t('app.workflow.schedule.summary.once', {
        time: formatLocalShortTime(trigger.at, t, language, now),
      })
  }
}

/** Next-fire cell: 已停用 when disabled, — without a derived time, local short time otherwise. */
export function nextFireText(
  schedule: Pick<Schedule, 'enabled' | 'nextFireAt'>,
  t: Translate,
  language: string,
  now: Date = new Date(),
): string {
  if (!schedule.enabled) return t('app.workflow.schedule.disabled')
  if (schedule.nextFireAt === undefined) return '—'
  return formatLocalShortTime(schedule.nextFireAt, t, language, now)
}
