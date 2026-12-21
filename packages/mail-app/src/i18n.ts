import { en } from './i18n/en.js'
import { zh, type Dictionary } from './i18n/zh.js'
import type { Locale } from './types.js'

export { en, zh }
export type { Dictionary }

/** User-facing text lives in the two dictionaries; helpers below format and surface errors. */

export function dictionary(locale: Locale): Dictionary {
  return locale === 'en' ? en : zh
}

export function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) => {
    const value = vars[key]
    return value === undefined ? match : String(value)
  })
}

/** A tool failure the way the UI sees it: `{ ok: false, code, message }` or a bare code. */
export interface ActionableError {
  ok: false
  code: string
  message: string
}

/**
 * R41: `<动作>失败：<detail>` with `detail` taken from `message` (or the legacy `summary`)
 * only — an unknown object is never stringified. Without a detail the generic
 * errors.unknown text stands alone; the raw code is appended so support can still see it.
 */
export function actionable(dict: Dictionary, error: ActionableError, action: string): string {
  const detail = error.message.trim()
  if (detail === '') return `${dict['errors.unknown']} (${error.code})`
  return format(dict['errors.actionFailed'], { action, detail })
}

/** Narrow helper for the one spot that renders raw labels: conf.<label> or the raw key. */
export function confLabel(dict: Dictionary, label: string): string {
  const key = `conf.${label}`
  return Object.hasOwn(dict, key) ? dict[key as keyof Dictionary] : label
}

/** The mode chip in the confirmation dialog: conf.mode_<UPPER> with a raw fallback. */
export function modeLabel(dict: Dictionary, mode: string): string {
  const key = `conf.mode_${mode.toUpperCase()}`
  return Object.hasOwn(dict, key) ? dict[key as keyof Dictionary] : mode
}
