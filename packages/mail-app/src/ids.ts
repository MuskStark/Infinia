/**
 * An entity id as the server answers it — a number — spelled the way this App
 * keeps ids (strings). The server accepts both spellings on the way back.
 * (Real-host finding: a numeric id read as `''`, so no account could ever be
 * selected and 「检查并发送」 stayed disabled.)
 */
export function idStr(value: unknown): string {
  if (typeof value === 'string') return value
  return typeof value === 'number' && Number.isInteger(value) ? String(value) : ''
}

export function idStrArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(idStr).filter((item) => item !== '') : []
}

