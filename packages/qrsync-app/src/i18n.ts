import { en } from './i18n/en.js'
import { zh, type Dictionary } from './i18n/zh.js'
import type { Locale } from './types.js'

export { en, zh }
export type { Dictionary }

/** User-facing text lives in the two dictionaries; helpers below format and map error codes. */

export function dictionary(locale: Locale): Dictionary {
  return locale === 'en' ? en : zh
}

export function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) => {
    const value = vars[key]
    return value === undefined ? match : String(value)
  })
}

export function errorMessage(dict: Dictionary, code: string): string {
  if (Object.hasOwn(dict, code)) return dict[code as keyof Dictionary]
  return `${dict.ERROR_GENERIC} (${code})`
}

/** Formats seconds the way the ready card's ETA does (digest §8 common.*). */
export function formatDuration(dict: Dictionary, seconds: number): string {
  if (seconds < 60) return format(dict['common.seconds'], { n: seconds })
  if (seconds < 3600) return format(dict['common.minutes'], { n: Math.ceil(seconds / 60) })
  return format(dict['common.hours'], { n: Math.ceil(seconds / 3600) })
}

/** 1 234 → "1,234"? No — the old App shows plain byte counts with a fixed unit ladder. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
