/*
 * Direct-open launchers (specs/mcp R35, E30, card R6.7 §2): the「工具」menu
 * opens an App without the model by appending a launcher card at the end of
 * the message flow. Launchers are client-local state — in-memory only, never
 * written to the session log — and disappear when the session changes.
 * `useMcpAppEntries` derives the menu entries from the servers' bound tools.
 */
import { useQuery, useQueries } from '@tanstack/react-query'
import { create } from 'zustand'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'

import { useMcpApps } from './context.js'
import { AppCard } from './AppCard.js'
import type { McpAppMenuEntry } from './menu.js'
import { serverDisplayName } from './serverName.js'

export interface McpAppLauncher {
  readonly id: string
  readonly serverId: string
  readonly resourceUri: string
}

interface LauncherState {
  /** The session the current launchers belong to (null on the home page). */
  sessionId: string | null
  launchers: readonly McpAppLauncher[]
  add(entry: { serverId: string; resourceUri: string }): void
  remove(id: string): void
}

let launcherSeq = 0

export const useMcpAppLauncherStore = create<LauncherState>()((set, get) => ({
  sessionId: null,
  launchers: [],
  add: (entry) => {
    launcherSeq += 1
    const launcher: McpAppLauncher = { id: `la_${launcherSeq}`, ...entry }
    set((state) => ({ launchers: [...state.launchers, launcher] }))
  },
  remove: (id) => {
    set((state) => ({ launchers: state.launchers.filter((candidate) => candidate.id !== id) }))
  },
}))

/**
 * Called when the session id changes: the previous session's launchers are
 * dropped (R35 — local state only). Resetting the same session is a no-op so
 * open launchers survive re-renders.
 */
export function resetMcpAppLaunchersForSession(sessionId: string | null): void {
  const state = useMcpAppLauncherStore.getState()
  if (state.sessionId === sessionId) return
  useMcpAppLauncherStore.setState({ sessionId, launchers: [] })
}

/** The context-free entries hook's state: the entries plus their load state. */
export interface McpAppEntriesState {
  /** One entry per (serverId, resourceUri) of ui-bound tools on enabled servers. */
  readonly entries: readonly McpAppMenuEntry[]
  /**
   * True while nothing can be shown yet — the server list itself is unknown,
   * or it is known but no App has been found while at least one server's tool
   * listing is still in flight. False as soon as one App is listed: a slow or
   * failing server never holds the list back (R124 ③, card R9.7). False
   * without an Api (nothing to wait for).
   */
  readonly loading: boolean
  /** Display names of the enabled servers whose tool listing ended in an error. */
  readonly unlisted: readonly string[]
}

/**
 * One retry, half a second later, for a server's tool listing: enough for a
 * server that is still starting, and a server that keeps failing settles on
 * its second attempt instead of the query library's default four (R124 ③,
 * card R9.7 — the default retries plus their backoff kept the tools page on
 *「正在加载…」for about twenty seconds on the real host).
 */
const TOOLS_LISTING_RETRY = { retry: 1, retryDelay: 500 }

/**
 * The menu entries derived straight from an Api (card U21, R124): one per
 * (serverId, resourceUri) of ui-bound tools on enabled servers — the same
 * query keys and labels as the provider-seamed `useMcpAppEntries`, so hosts
 * outside a chat page (the tools page) list the same Apps. The entries grow
 * as each server's listing arrives; a server that failed is reported in
 * `unlisted` instead of being waited for (react-query v5: a disabled query
 * stays pending, so `loading` is false without an Api — nothing is in flight).
 */
export function useMcpAppEntriesOf(api: Api | null): McpAppEntriesState {
  const { t } = useTranslation()
  const serversQuery = useQuery({
    queryKey: ['mcp', 'servers'],
    enabled: api !== null,
    queryFn: async () => (await api?.mcp.listMcpServers()) ?? { items: [], nextCursor: null },
  })
  const servers = (serversQuery.data?.items ?? []).filter((server) => server.enabled)
  const toolsQueries = useQueries({
    queries: servers.map((server) => ({
      queryKey: ['mcp', 'servers', server.id, 'tools'],
      enabled: api !== null,
      ...TOOLS_LISTING_RETRY,
      queryFn: async () => (await api?.mcp.listMcpTools(server.id)) ?? { items: [], nextCursor: null },
    })),
  })
  const entries: McpAppMenuEntry[] = []
  const unlisted: string[] = []
  let anyListingInFlight = false
  servers.forEach((server, index) => {
    const listing = toolsQueries[index]
    if (listing === undefined) return
    const label = serverDisplayName(server, {
      excel: t('app.chat.mcpApps.excelAppName'),
      qrsync: t('app.chat.mcpApps.qrsyncAppName'),
      email: t('app.chat.mcpApps.emailAppName'),
      learning: t('app.chat.mcpApps.learningAppName'),
    })
    if (listing.isError) unlisted.push(label)
    if (listing.isPending) anyListingInFlight = true
    const tools = listing.data?.items ?? []
    const seen = new Set<string>()
    for (const tool of tools) {
      const resourceUri = tool.ui?.resourceUri
      if (resourceUri === undefined) continue
      if (seen.has(resourceUri)) continue
      seen.add(resourceUri)
      entries.push({
        serverId: server.id,
        resourceUri,
        label,
        serverName: server.name,
        transport: server.transport,
        toolCount: tools.length,
      })
    }
  })
  const loading = api !== null && (serversQuery.isPending || (anyListingInFlight && entries.length === 0))
  return { entries, loading, unlisted }
}

/** The menu entries: one per (serverId, resourceUri) of ui-bound tools on enabled servers. */
export function useMcpAppEntries(): readonly McpAppMenuEntry[] {
  return useMcpAppEntriesOf(useMcpApps()?.api ?? null).entries
}

const CARD_CLASS =
  'mb-3 ml-10 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] ' +
  'px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]'

/** One launcher card: an AppCard without input/result, mounted immediately (R35). */
function LauncherCard({ launcherId, serverId, resourceUri }: { launcherId: string; serverId: string; resourceUri: string }): ReactNode {
  const remove = useMcpAppLauncherStore((state) => state.remove)
  const rootRef = (el: HTMLDivElement | null): void => {
    el?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div data-part="mcp-app-launcher" data-launcher-id={launcherId} ref={rootRef} className={CARD_CLASS}>
      <AppCard
        serverId={serverId}
        resourceUri={resourceUri}
        autoOpen
        registryKey={`launcher:${launcherId}`}
        onClosed={() => {
          remove(launcherId)
        }}
      />
    </div>
  )
}

/**
 * The launcher row rendered after the message list's last row; nothing
 * without a provider (embedded lists) and nothing when no launcher is open.
 */
export function LauncherCards(): ReactNode {
  const apps = useMcpApps()
  const launchers = useMcpAppLauncherStore((state) => state.launchers)
  if (apps === null || launchers.length === 0) return null
  return (
    <div data-part="mcp-app-launchers">
      {launchers.map((launcher) => (
        <LauncherCard
          key={launcher.id}
          launcherId={launcher.id}
          serverId={launcher.serverId}
          resourceUri={launcher.resourceUri}
        />
      ))}
    </div>
  )
}
