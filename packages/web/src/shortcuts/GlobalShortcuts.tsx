// App wiring for the global shortcuts (card F1.7; card U14 / specs/web
// R106 retired the list-bar action): binds the shortcut actions to the real
// seams — the command palette store, the router, the browser print dialog,
// the fullscreen API and the desktop host zoom control (R25). Mounts inside
// the router context (it calls useNavigate). Renders nothing.
//
// R104 (card U12): Mod+N runs the shared reuse-or-create new-session action
// (chat/session/useNewSession) instead of plain navigation — the action the
// header「⋯」menu's 新对话 item runs. The action's hook needs the Api, query
// and toast hosts, so a bridge component mounts only when an Api provider is
// present (bare previews keep the old navigate-home fallback) and hands the
// action up through a registration ref; the listener itself never rebinds.
// The bridge derives the currently open session id from the router pathname.
//
// F4.8: user overrides from the settings `client` group
// (`shortcuts.bindings`, edited on /settings/shortcuts) ride along — the
// settings document is already in the query cache (the chat settings read
// it), so the map here just projects it; until it arrives the defaults
// apply. 〔2026-12-13 补 · specs/web R91〕 so do the per-row enable states
// (`shortcuts.enabled`) and the 数字快捷键 mode (`shortcuts.numberMode`):
// Mod+1–9 selects the list-order Nth session (pinned first, then recency —
// the sidebar's ordering) unless the mode is 'off'.
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session, SessionList, SettingsDocument } from '@infinia/v2-protocol'

import { openCommandPalette, toggleCommandPalette } from '../command/index.js'
import { routes } from '../app/router.js'
import { useOptionalApi } from '../chat/session/api.js'
import { useNewSessionAction } from '../chat/session/useNewSession.js'
import { SESSIONS_QUERY_KEY, SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import {
  CLIENT_KEYS,
  parseShortcutBindings,
  parseShortcutEnabled,
  parseShortcutNumberMode,
} from '../settings/clientSettings.js'
import { sortByPinnedThenRecency } from '../sidebar/grouping.js'
import { getDesktopBridge } from '../platform/desktopBridge.js'
import {
  DEFAULT_ACTION_KEYS,
  resolveShortcutEnabled,
  resolveShortcutKeys,
  type ShortcutActionId,
} from './shortcutRegistry.js'
import { useGlobalShortcuts } from './useGlobalShortcuts.js'

/** `/sessions/<id>` → the decoded id; every other path has no open session. */
export function sessionIdFromPath(pathname: string): string | null {
  const match = /^\/sessions\/(.+)$/.exec(pathname)
  const rawId = match?.[1]
  if (rawId === undefined || rawId === '') return null
  try {
    return decodeURIComponent(rawId)
  } catch {
    return rawId
  }
}

/**
 * Mounts the reuse-or-create hook (which needs the Api/query/toast hosts)
 * and registers the built action with the parent listener wiring.
 */
function NewSessionActionBridge({ register }: { register: (action: (() => void) | null) => void }): null {
  const sessionId = useRouterState({ select: (state) => sessionIdFromPath(state.location.pathname) })
  const runNewSession = useNewSessionAction(sessionId)
  useEffect(() => {
    register(runNewSession)
    return () => register(null)
  }, [register, runNewSession])
  return null
}

/** The listener's projection of the settings document (keys/enables/mode). */
interface ShortcutSettings {
  keys: Record<ShortcutActionId, string>
  enabled: Record<ShortcutActionId, boolean>
  numberMode: 'conversation' | 'off'
}

function shortcutSettingsOf(document: SettingsDocument): ShortcutSettings {
  return {
    keys: resolveShortcutKeys(parseShortcutBindings(document.client[CLIENT_KEYS.shortcutBindings])),
    enabled: resolveShortcutEnabled(parseShortcutEnabled(document.client[CLIENT_KEYS.shortcutEnabled])),
    numberMode: parseShortcutNumberMode(document.client[CLIENT_KEYS.shortcutNumberMode]) ?? 'conversation',
  }
}

export function GlobalShortcuts(): ReactNode {
  const navigate = useNavigate()
  const api = useOptionalApi()
  const [newSessionAction, setNewSessionAction] = useState<(() => void) | null>(null)
  const register = useCallback((action: (() => void) | null) => setNewSessionAction(() => action), [])

  const settingsQuery = useQuery<SettingsDocument, Error, ShortcutSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('GlobalShortcuts requires an ApiProvider above the component.')
      }
      return api.settings.getSettings({ signal })
    },
    enabled: api !== null,
    select: shortcutSettingsOf,
    staleTime: Infinity,
  })

  // The 数字快捷键 list: the sidebar's visible sessions (non-archived),
  // pinned first then recency — Mod+N selects the Nth of them.
  const sessionsQuery = useQuery<SessionList, Error, Session[]>({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('GlobalShortcuts requires an ApiProvider above the component.')
      }
      return api.sessions.listSessions({ archived: true }, { signal })
    },
    enabled: api !== null,
    staleTime: Infinity,
    select: (list) => sortByPinnedThenRecency(list.items.filter((session) => !session.archived)),
  })

  const settings = settingsQuery.data
  const actions = useMemo(
    () => ({
      togglePalette: toggleCommandPalette,
      openPalette: openCommandPalette,
      newSession: () => {
        if (newSessionAction !== null) newSessionAction()
        else void navigate({ to: routes.home })
      },
      openSettings: () => {
        void navigate({ to: '/settings/general' })
      },
      print: () => {
        window.print()
      },
      exitFullscreen: () => {
        if (document.fullscreenElement !== null) void document.exitFullscreen()
      },
      zoomIn: () => {
        void getDesktopBridge()?.adjustZoom?.(0.1).catch(() => {})
      },
      zoomOut: () => {
        void getDesktopBridge()?.adjustZoom?.(-0.1).catch(() => {})
      },
      zoomReset: () => {
        void getDesktopBridge()?.adjustZoom?.(0, true).catch(() => {})
      },
    }),
    [navigate, newSessionAction],
  )
  useGlobalShortcuts(
    actions,
    settings?.keys ?? DEFAULT_ACTION_KEYS,
    settings === undefined ? {} : { enabled: settings.enabled },
  )

  // 数字快捷键 (specs/web R91 〔2026-12-13 补〕): Mod+1–9 → the Nth session
  // of the sidebar order. Digits never collide with the registry (its keys
  // are letters/,/=,-,0,Escape... except 0 for zoom reset — Mod+0 is the
  // zoom row's, so the number card starts at 1 and shares nothing).
  const numberMode = settings?.numberMode ?? 'conversation'
  const sessions = sessionsQuery.data
  useEffect(() => {
    if (numberMode !== 'conversation') return
    const onKeyDown = (event: KeyboardEvent): void => {
      const apple = /mac/i.test(window.navigator.userAgent)
      const mod = apple ? event.metaKey : event.ctrlKey
      if (!mod || event.altKey || event.shiftKey) return
      if (!/^[1-9]$/.test(event.key)) return
      const target = sessions?.[Number(event.key) - 1]
      if (target === undefined) return
      event.preventDefault()
      void navigate({ to: '/sessions/$id', params: { id: target.id } })
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [numberMode, sessions, navigate])

  return api === null ? null : <NewSessionActionBridge register={register} />
}
