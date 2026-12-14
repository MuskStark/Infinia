// F7.3 update push store: `platform:updateState` pushes land in an external
// store the update panel and the nav rail's red dot read; the store is
// host-attached in main.tsx and the push wins over the poll (desktop host is
// the updater truth, spec S-20 updater state machine). R27 (card R7.1): a
// stale preload may lack `onUpdateState` — the attach degrades to a no-op.
import { describe, expect, it, vi } from 'vitest'
import type { UpdateStatus } from '@infinia/v2-protocol'

import type { DesktopCapabilities, InfiniaDesktopBridge } from '../platform/desktopBridge.js'
import {
  attachUpdatePushFromBridge,
  getUpdatePush,
  handleUpdateState,
  resetUpdatePush,
  subscribeUpdatePush,
  updateAvailableOf,
  useUpdatePush,
} from './updatePush.js'
import { renderHook } from '@testing-library/react'

const STATUS: UpdateStatus = { currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' }

/** A full bridge fake; delete members to model a stale preload. */
function fakeBridge(): InfiniaDesktopBridge {
  const noop = vi.fn(() => Promise.resolve())
  return {
    bootstrap: vi.fn(() => Promise.resolve({ token: 't', port: 1, pid: 1 })),
    pickFiles: vi.fn(() => Promise.resolve([])),
    pickDirectory: vi.fn(() => Promise.resolve(null)),
    openExternal: noop,
    revealInFolder: vi.fn(() => Promise.resolve(true)),
    copyImageToClipboard: noop,
    copyText: noop,
    notify: noop,
    windowControls: vi.fn(() => ({ minimize: noop, maximize: noop, close: noop })),
    restartBackend: noop,
    updateCheck: vi.fn(() => Promise.resolve<UpdateStatus>({ currentVersion: '1.0.0', status: 'idle' })),
    capabilities: vi.fn((): DesktopCapabilities => ({ desktop: true, systemNotifications: true, updates: true })),
    setUnreadCount: noop,
    adjustZoom: vi.fn(() => Promise.resolve(1)),
    onUpdateState: vi.fn(() => () => {}),
    onBackendState: vi.fn(() => () => {}),
  }
}

describe('updatePush store', () => {
  it('starts empty and stores the latest push', () => {
    resetUpdatePush()
    expect(getUpdatePush()).toBeNull()
    handleUpdateState({ currentVersion: '1.2.0', status: 'checking' })
    expect(getUpdatePush()?.status).toBe('checking')
    handleUpdateState(STATUS)
    expect(getUpdatePush()).toEqual(STATUS)
    resetUpdatePush()
    expect(getUpdatePush()).toBeNull()
  })

  it('notifies subscribers on every push and supports unsubscribe', () => {
    resetUpdatePush()
    const listener = vi.fn()
    const unsubscribe = subscribeUpdatePush(listener)
    handleUpdateState(STATUS)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    handleUpdateState({ currentVersion: '1.2.0', status: 'failed' })
    expect(listener).toHaveBeenCalledTimes(1)
    resetUpdatePush()
  })

  it('useUpdatePush reflects pushes through the external store', () => {
    resetUpdatePush()
    const { result, rerender } = renderHook(() => useUpdatePush())
    expect(result.current).toBeNull()
    handleUpdateState(STATUS)
    rerender()
    expect(result.current).toEqual(STATUS)
    resetUpdatePush()
  })

  it('updateAvailableOf is true while downloading, ready, or available for manual download', () => {
    expect(updateAvailableOf(null)).toBe(false)
    expect(updateAvailableOf({ currentVersion: '1', status: 'idle' })).toBe(false)
    expect(updateAvailableOf({ currentVersion: '1', status: 'checking' })).toBe(false)
    expect(updateAvailableOf({ currentVersion: '1', status: 'failed' })).toBe(false)
    expect(updateAvailableOf({ currentVersion: '1', status: 'downloading' })).toBe(true)
    expect(updateAvailableOf({ currentVersion: '1', status: 'ready' })).toBe(true)
    // 〔2026-12-13 补 · 发布卡〕 the manual-download state lights the red dot too.
    expect(updateAvailableOf({ currentVersion: '1', status: 'available', latestVersion: '2' })).toBe(true)
  })
})

describe('attachUpdatePushFromBridge (E233, R27)', () => {
  it('subscribes through onUpdateState and the push lands in the store', () => {
    resetUpdatePush()
    const bridge = fakeBridge()
    const unsubscribe = attachUpdatePushFromBridge(bridge)
    expect(bridge.onUpdateState).toHaveBeenCalledTimes(1)
    const handler = (bridge.onUpdateState as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as (s: UpdateStatus) => void
    handler(STATUS)
    expect(getUpdatePush()).toEqual(STATUS)
    unsubscribe()
  })

  it('returns a no-op unsubscribe when the stale preload lacks onUpdateState', () => {
    resetUpdatePush()
    const bridge = fakeBridge()
    delete bridge.onUpdateState
    const unsubscribe = attachUpdatePushFromBridge(bridge)
    expect(unsubscribe).toBeInstanceOf(Function)
    unsubscribe()
    expect(getUpdatePush()).toBeNull()
  })
})
