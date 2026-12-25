/*
 * Desktop integration syncs (specs/web R86/R87 〔2026-12-13 补〕, specs/desktop
 * R29): the app-wide effects of the general and notifications settings that
 * live outside any page. The single global-event tap lives in
 * DesktopIntegration.tsx (DesktopNotifier) — a second tap would split the
 * stream — so this module carries the pieces that need no event stream:
 *
 * - DesktopSettingsSync: mirrors the `ext.desktop` group into the Electron
 *   main process (`platform:setDesktopSettings`) whenever the settings
 *   document changes, so tray/autostart/proxy/power-save/DevTools follow the
 *   saved group without a reload (R29 ①: the push also heals the mirror).
 * - UpdatePopupSync: one system notification per update-ready episode when
 *   `popupUpdate` is on under the master.
 * - playCompletionChime / turnActivitySyncReducer: the turn-completed chime
 *   and the busy rule the event tap applies.
 *
 * All of them degrade to nothing in the browser (no bridge) or without an
 * Api (policy = defaults: master off, sound off — nothing pops or plays).
 */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { Event } from '@infinia/v2-client'

import { DEFAULT_NOTIFICATION_POLICY, type NotificationPolicy } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { getDesktopBridge } from '../platform/desktopBridge.js'
import { useDesktopSettingsGroup, useNotificationPolicy } from '../settings/queries.js'
import { useUpdatePush } from './updatePush.js'
import { useTranslation } from 'react-i18next'

/** One short two-tone chime, synthesized — the app ships no audio asset. */
export function playCompletionChime(audioContextFactory: typeof AudioContext | undefined): void {
  if (audioContextFactory === undefined) return
  try {
    const ctx = new audioContextFactory()
    const now = ctx.currentTime
    for (const [offset, frequency] of [
      [0, 880],
      [0.12, 1174.66],
    ] as const) {
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.frequency.value = frequency
      oscillator.type = 'sine'
      gain.gain.setValueAtTime(0.001, now + offset)
      gain.gain.exponentialRampToValueAtTime(0.18, now + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.28)
      oscillator.connect(gain).connect(ctx.destination)
      oscillator.start(now + offset)
      oscillator.stop(now + offset + 0.3)
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => {})
    }, 600)
  } catch {
    // No audio output available: the setting simply has no audible effect.
  }
}

/** The latest policy as a ref (handlers read it without re-subscribing). */
export function usePolicyRef(policy: NotificationPolicy | undefined): RefObject<NotificationPolicy> {
  const ref = useRef<NotificationPolicy>(DEFAULT_NOTIFICATION_POLICY)
  ref.current = policy ?? DEFAULT_NOTIFICATION_POLICY
  return ref
}

/**
 * True when a turn is running (from the global event stream). Multiple turns
 * may overlap; the next completion clears the flag — a strictly-counted
 * version would desync on events missed while offline, and the power-save
 * blocker is a best-effort battery guard, not a correctness primitive
 * (specs/desktop R29 ⑤).
 */
export function turnActivitySyncReducer(busy: boolean, event: Event): boolean {
  if (event.type === 'turn.started') return true
  if (event.type === 'turn.completed' || event.type === 'turn.failed' || event.type === 'turn.cancelled') {
    return false
  }
  return busy
}

/** Mirrors `ext.desktop` into the Electron main process (R29 ①). */
export function DesktopSettingsSync(): ReactNode {
  const api = useOptionalApi()
  const desktop = useDesktopSettingsGroup(api)
  const settings = desktop.data
  useEffect(() => {
    if (settings === undefined) return
    const bridge = getDesktopBridge()
    // R27: a stale preload may lack the channel — the mirror just degrades.
    if (bridge?.setDesktopSettings === undefined) return
    void bridge.setDesktopSettings(settings).catch(() => {})
  }, [settings])
  return null
}

/** One system notification per update-ready episode (`popupUpdate`). */
export function UpdatePopupSync(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const platform = usePlatform()
  const policy = useNotificationPolicy(api)
  const policyRef = usePolicyRef(policy.data)
  const notifiedRef = useRef(false)
  const status = useUpdatePush()?.status ?? null

  useEffect(() => {
    if (status !== 'ready') {
      notifiedRef.current = false
      return
    }
    if (notifiedRef.current) return
    notifiedRef.current = true
    const prefs = policyRef.current
    if (!prefs.popupsMaster || !prefs.popupUpdate) return
    if (!platform.capabilities().systemNotifications) return
    void platform.notify(t('app.desktop.notify.updateReady'), t('app.desktop.notify.updateReadyBody')).catch(() => {})
  }, [status, platform, policyRef, t])
  return null
}
