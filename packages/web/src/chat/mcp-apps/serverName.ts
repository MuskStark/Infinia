/*
 * Display helpers for the App card header (card R6.7 §2): the owning server's
 * display name from the cached servers list (falling back to the id until the
 * list loads) and the App name carried in the resource URI.
 */
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import type { Api } from '@infinia/v2-client'

import { useMcpApps } from './context.js'

/** The localized display names of the built-in servers the UI renames. */
export interface BuiltinServerNames {
  readonly excel: string
  readonly qrsync: string
  readonly email: string
  readonly learning: string
}

/**
 * The name the interface shows for a server: its own, except the built-in
 * servers that are named in the UI language — the「＋」menu, the tools
 * page rail and the card header then agree (on the real host the card read
 * "Excel Splitter" next to a「Excel 拆分」row). The qrsync Offline Transfer
 * server is named the same way (specs/qrsync 接口).
 */
export function serverDisplayName(server: { readonly id: string; readonly transport: string; readonly name: string }, builtinNames: BuiltinServerNames): string {
  if (server.transport !== 'builtin') return server.name
  if (server.id === 'excel') return builtinNames.excel
  if (server.id === 'qrsync') return builtinNames.qrsync
  if (server.id === 'email') return builtinNames.email
  if (server.id === 'learning') return builtinNames.learning
  return server.name
}

/** Display name of the owning server; falls back to the id until the list loads. */
export function useServerName(api: Api | null, serverId: string): string {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: SERVERS_QUERY_KEY,
    enabled: api !== null,
    queryFn: async () => (await api?.mcp.listMcpServers()) ?? { items: [], nextCursor: null },
  })
  const server = query.data?.items.find((candidate) => candidate.id === serverId)
  return server === undefined ? serverId : serverDisplayName(server, builtinNamesOf(t))
}

/** The built-ins' names from the i18n segment. */
function builtinNamesOf(t: (key: string) => string): BuiltinServerNames {
  return { excel: t('app.chat.mcpApps.excelAppName'), qrsync: t('app.chat.mcpApps.qrsyncAppName'), email: t('app.chat.mcpApps.emailAppName'), learning: t('app.chat.mcpApps.learningAppName') }
}

/** Cache key of the servers list the card helpers read. */
export const SERVERS_QUERY_KEY = ['mcp', 'servers'] as const

type ServerList = Awaited<ReturnType<Api['mcp']['listMcpServers']>>

/**
 * What the cached servers list says about `serverId` (card R9.9, S-07 R30a):
 * a built-in server, a user server, or not listed yet. A pure cache read — a
 * card never waits for the list to open.
 */
export function builtinStateOf(queryClient: QueryClient, serverId: string): 'builtin' | 'user' | 'unknown' {
  const list = queryClient.getQueryData<ServerList>(SERVERS_QUERY_KEY)
  const server = list?.items.find((candidate) => candidate.id === serverId)
  if (server === undefined) return 'unknown'
  return server.transport === 'builtin' ? 'builtin' : 'user'
}

/** The App name for the iframe title: the last path segment of the resource URI. */
export function appNameOf(resourceUri: string): string {
  const path = resourceUri.slice('ui://'.length)
  return path.split('/').at(-1) ?? resourceUri
}
