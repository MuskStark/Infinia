import type { SummaryRow } from './types.js'

/** Small shared formatters for tabs: local date/time display, archive day bounds, and
 * the summary-row helpers the confirmation dialog needs. */

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/** `yyyy-MM-dd HH:mm` in local time (the old records view's shape); a non-date renders raw. */
export function formatDateTime(iso: string): string {
  if (iso === '') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The recipients of a summary value: a JSON array of strings, or a comma-separated list. */
export function summaryList(value: string): string[] {
  const trimmed = value.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  }
  return trimmed
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '')
}

/** The `to` row of one group decides the group's recipient count (R34). */
export function groupRecipientCount(rows: readonly { label: string; value: string }[]): number {
  const to = rows.find(row => row.label === 'to')
  if (to === undefined) return 0
  return summaryList(to.value).length
}

/** Groups the summary rows in order of first appearance: meta rows (group null) first. */
export function summaryGroups(rows: readonly SummaryRow[]): { group: string; rows: SummaryRow[] }[] {
  const order: string[] = []
  const byGroup = new Map<string, SummaryRow[]>()
  for (const row of rows) {
    if (row.group === null) continue
    const existing = byGroup.get(row.group)
    if (existing === undefined) {
      order.push(row.group)
      byGroup.set(row.group, [row])
    } else {
      existing.push(row)
    }
  }
  return order.map(group => ({ group, rows: byGroup.get(group) as SummaryRow[] }))
}
