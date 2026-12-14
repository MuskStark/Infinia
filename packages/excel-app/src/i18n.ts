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
  return `${dict['ERROR_GENERIC']} (${code})`
}
