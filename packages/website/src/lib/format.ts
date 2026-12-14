import type { Language } from '../i18n/index.js'

/** How the site writes a date in each language: 2026年12月12日 / Dec 12, 2026. */
export function formatDate(iso: string, language: Language): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const day = date.getUTCDate()
  const year = date.getUTCFullYear()
  if (language === 'zh') return `${year}年${date.getUTCMonth() + 1}月${day}日`
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getUTCMonth()] ?? ''
  return `${month} ${day}, ${year}`
}

/** A count with its locale's digit grouping: 12,345. */
export function formatNumber(value: number, language: Language): string {
  return value.toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')
}

/** Bytes in the unit a person reads: 1.2 MB (the size row of the detail page, R16). */
export function formatBytes(bytes: number, language: Language): string {
  if (bytes < 1024) return `${formatNumber(bytes, language)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  // One decimal only where it carries information (1.5 KB); 20 MB stays 20 MB.
  const digits = value < 10 && !Number.isInteger(value) ? 1 : 0
  return `${value.toFixed(digits)} ${units[unit] ?? 'KB'}`
}
