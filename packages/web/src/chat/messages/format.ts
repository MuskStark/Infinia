// Formatting helpers for the message footer meta line (card U9, specs/web
// R95). Cherry formats the stamp with dayjs('MM/DD HH:mm') and the token
// count with a compact Intl number format; these are the locale-free
// equivalents — the stamp is padded manually and the compact formatter
// (k / 万) is deterministic, so tests do not depend on ICU versions.
import type { MessagePart } from '@infinia/v2-client'

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/**
 * `MM/DD HH:mm` (Cherry MessageHeader's stamp format) from an ISO string;
 * undefined when the input is not a parseable date.
 */
export function formatStamp(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return undefined
  return `${pad(at.getMonth() + 1)}/${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
}

function trim1(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

/**
 * Compact token count in Cherry's `{{value}} Tokens` shape: ≥10000 reads in
 * 万 (zh-cn convention), ≥1000 in k, smaller counts verbatim.
 */
export function formatTokens(count: number): string {
  if (count >= 10000) return `${trim1(count / 10000)}万 Tokens`
  if (count >= 1000) return `${trim1(count / 1000)}k Tokens`
  return `${count} Tokens`
}

/**
 * `MM/DD HH:mm` of the frame's last settled part (`endedAt`, else the
 * `startedAt` of the last part), for the settled meta line.
 */
export function settledStampOf(parts: readonly MessagePart[]): string | undefined {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (part === undefined) continue
    const stamp = formatStamp(part.endedAt ?? part.startedAt)
    if (stamp !== undefined) return stamp
  }
  return undefined
}
