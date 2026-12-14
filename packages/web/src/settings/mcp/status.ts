// Shared presentation mapping for the S-07 connection state machine:
// 已连接绿 / 连接中蓝 / 失败红 / 未连接灰 (F4.5). Colors come only from
// theme tokens; labels come from i18n keys so nothing hardcodes copy here.
import type { McpServer } from '@infinia/v2-protocol'

export type McpServerStatus = McpServer['status']

export type McpStatusTone = 'ok' | 'running' | 'danger' | 'neutral'

export const MCP_STATUS_TONES: Record<McpServerStatus, McpStatusTone> = {
  connected: 'ok',
  connecting: 'running',
  failed: 'danger',
  disconnected: 'neutral',
}

const TONE_DOT_CLASS: Record<McpStatusTone, string> = {
  ok: 'bg-[color:var(--success)]',
  running: 'bg-[color:var(--info)]',
  danger: 'bg-[color:var(--danger)]',
  neutral: 'bg-[color:var(--text-3)]',
}

export function statusDotClass(status: McpServerStatus): string {
  return TONE_DOT_CLASS[MCP_STATUS_TONES[status]]
}

const TONE_BADGE_CLASS: Record<McpStatusTone, string> = {
  ok: 'bg-[color:var(--success-soft)] text-[color:var(--success)]',
  running: 'bg-[color:var(--info-soft)] text-[color:var(--info)]',
  danger: 'bg-[color:var(--danger-soft)] text-[color:var(--danger)]',
  neutral: 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]',
}

export function statusBadgeClass(status: McpServerStatus): string {
  return TONE_BADGE_CLASS[MCP_STATUS_TONES[status]]
}

/** i18n key per status value (literal union so t() stays key-checked). */
export type McpStatusLabelKey =
  | 'app.mcp.status.connected'
  | 'app.mcp.status.connecting'
  | 'app.mcp.status.failed'
  | 'app.mcp.status.disconnected'

export const MCP_STATUS_LABEL_KEYS: Record<McpServerStatus, McpStatusLabelKey> = {
  connected: 'app.mcp.status.connected',
  connecting: 'app.mcp.status.connecting',
  failed: 'app.mcp.status.failed',
  disconnected: 'app.mcp.status.disconnected',
}

export function statusLabelKey(status: McpServerStatus): McpStatusLabelKey {
  return MCP_STATUS_LABEL_KEYS[status]
}

export type McpTransportLabelKey = 'app.mcp.transport.stdio' | 'app.mcp.transport.http' | 'app.mcp.transport.sse'

export function transportLabelKey(transport: McpServer['transport']): McpTransportLabelKey {
  switch (transport) {
    case 'http':
      return 'app.mcp.transport.http'
    case 'sse':
      return 'app.mcp.transport.sse'
    default:
      return 'app.mcp.transport.stdio'
  }
}

/** The detail form's type select labels (Cherry `settings.mcp.stdio` copy, R88). */
export type McpTypeSelectLabelKey = 'app.mcp.type.stdio' | 'app.mcp.type.http' | 'app.mcp.type.sse'

export function typeSelectLabelKey(transport: McpServer['transport']): McpTypeSelectLabelKey {
  switch (transport) {
    case 'http':
      return 'app.mcp.type.http'
    case 'sse':
      return 'app.mcp.type.sse'
    default:
      return 'app.mcp.type.stdio'
  }
}

// R88（卡 U8）: the list-row transport badge — Cherry `McpServerCard` renders
// STDIO muted, SSE in success tones and streamableHttp in info tones.
export type McpTypeBadgeLabelKey = 'app.mcp.types.stdio' | 'app.mcp.types.sse' | 'app.mcp.types.http'

export function typeBadgeLabelKey(transport: McpServer['transport']): McpTypeBadgeLabelKey {
  switch (transport) {
    case 'http':
      return 'app.mcp.types.http'
    case 'sse':
      return 'app.mcp.types.sse'
    default:
      return 'app.mcp.types.stdio'
  }
}

export function typeBadgeClass(transport: McpServer['transport']): string {
  switch (transport) {
    case 'http':
      return 'bg-[color:var(--info-soft)] text-[color:var(--info)]'
    case 'sse':
      return 'bg-[color:var(--success-soft)] text-[color:var(--success)]'
    default:
      return 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]'
  }
}
