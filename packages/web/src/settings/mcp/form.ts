// Form model of the MCP server detail (F4.5): the editable projection of an
// McpServer plus the header-row bookkeeping that keeps credential values out
// of the DOM — existing rows never receive the stored value (the input stays
// empty and shows 已设置); at save time untouched rows take the original
// value from the server record, typed rows replace it.
import type { CreateMcpServerBody, McpServer, McpTransport, UpdateMcpServerBody } from '@infinia/v2-protocol'

/** One editable header row; `existing` marks a row that came with the server. */
export interface McpHeaderRow {
  key: string
  /** Typed replacement value; '' on an existing row means "keep as is". */
  value: string
  existing: boolean
}

export interface McpServerFormState {
  name: string
  transport: McpTransport
  /** stdio only. */
  command: string
  /** stdio only; one argument per line. */
  argsText: string
  /** http/sse only. */
  url: string
  headerRows: McpHeaderRow[]
  enabled: boolean
}

export function initFormState(server: McpServer | null): McpServerFormState {
  if (server === null) {
    return {
      name: '',
      transport: 'stdio',
      command: '',
      argsText: '',
      url: '',
      headerRows: [],
      enabled: true,
    }
  }
  return {
    name: server.name,
    transport: server.transport,
    command: server.command ?? '',
    argsText: (server.args ?? []).join('\n'),
    url: server.url ?? '',
    headerRows: rowsOfHeaders(server.headers),
    enabled: server.enabled,
  }
}

export function rowsOfHeaders(headers: Record<string, string> | undefined): McpHeaderRow[] {
  if (headers === undefined) return []
  return Object.keys(headers).map((key) => ({ key, value: '', existing: true }))
}

/**
 * Builds the wire `headers` record: typed values win, untouched existing
 * rows carry their original value (which never rendered anywhere).
 */
export function mergeHeaderRows(
  rows: readonly McpHeaderRow[],
  original: Record<string, string> | undefined,
): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const row of rows) {
    const key = row.key.trim()
    if (key === '') continue
    const typed = row.value !== ''
    const value = typed ? row.value : (original?.[key] ?? '')
    out[key] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Validation error i18n keys (literal union so t() stays key-checked). */
export type McpFormErrorKey =
  | 'app.mcp.form.invalidName'
  | 'app.mcp.form.invalidCommand'
  | 'app.mcp.form.invalidUrl'
  | 'app.mcp.form.invalidHeader'

/** Validation error key, or null when the form is sendable. */
export function formErrorKey(
  state: McpServerFormState,
  originalHeaders: Record<string, string> | undefined,
): McpFormErrorKey | null {
  if (state.name.trim() === '') return 'app.mcp.form.invalidName'
  if (state.transport === 'stdio' && state.command.trim() === '') return 'app.mcp.form.invalidCommand'
  if (state.transport !== 'stdio' && !validHttpUrl(state.url)) return 'app.mcp.form.invalidUrl'
  if (headerRowsInvalid(state, originalHeaders)) return 'app.mcp.form.invalidHeader'
  return null
}

function headerRowsInvalid(
  state: McpServerFormState,
  originalHeaders: Record<string, string> | undefined,
): boolean {
  const seen = new Set<string>()
  for (const row of state.headerRows) {
    const key = row.key.trim()
    if (key === '') return true
    if (seen.has(key)) return true
    seen.add(key)
    // A kept row must still exist in the original record, otherwise there is
    // no stored value to fall back to and the row would silently send ''.
    if (row.value === '' && (originalHeaders?.[key] ?? '') === '') return true
  }
  return false
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** Request bodies derived from the form; transport fields are per R18. */
export function toCreateBody(state: McpServerFormState, originalHeaders: Record<string, string> | undefined): CreateMcpServerBody {
  const base: CreateMcpServerBody = { name: state.name.trim(), transport: state.transport, enabled: state.enabled }
  return withTransportFields(base, state, originalHeaders)
}

export function toUpdateBody(state: McpServerFormState, originalHeaders: Record<string, string> | undefined): UpdateMcpServerBody {
  const base: UpdateMcpServerBody = { name: state.name.trim(), enabled: state.enabled }
  return withTransportFields(base, state, originalHeaders)
}

function withTransportFields<T extends CreateMcpServerBody | UpdateMcpServerBody>(
  base: T,
  state: McpServerFormState,
  originalHeaders: Record<string, string> | undefined,
): T {
  const next: T = { ...base }
  if (state.transport === 'stdio') {
    next.command = state.command.trim()
    const args = state.argsText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
    if (args.length > 0) next.args = args
  } else {
    next.url = state.url.trim()
    const headers = mergeHeaderRows(state.headerRows, originalHeaders)
    if (headers !== undefined) {
      next.headers = headers
    } else if (originalHeaders !== undefined && Object.keys(originalHeaders).length > 0) {
      // Every existing row was removed: the update is a partial merge on the
      // server, so an explicit empty record is what clears the stored headers.
      next.headers = {}
    }
  }
  return next
}
