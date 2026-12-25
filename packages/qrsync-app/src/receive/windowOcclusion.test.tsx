import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import type { ToolResult } from '../bridge/result.js'
import type { CaptureFrame, Region } from '../types.js'
import { QrsyncBridgeProvider } from '../bridge/react.js'
import { ReceiveTab } from './ReceiveTab.js'
import { REGION_STORAGE_KEY, resetRegionStorageForTests } from './region.js'

vi.mock('./frame.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./frame.js')>()
  // jsdom never fires Image events, so the real decode would leave every tick
  // pending forever. These tests drive the answered frame itself (R14): the
  // occlusion flag is read before the decode, so a null decode is exactly
  // what a tick needs to finish and let the next frame through.
  return { ...actual, decodeFrame: vi.fn(async (): Promise<null> => null) }
})

/** A fake bridge: the handshake done, every tool answering an empty success. */
function fakeBridge(overrides: Partial<BridgeClient> = {}): BridgeClient {
  const ok = (data: Record<string, unknown> = {}): ToolResult => ({ ok: true, data })
  const base: BridgeClient = {
    ready: true,
    locale: 'zh',
    theme: 'light',
    initial: null,
    prepare: vi.fn(async () => ok()),
    frames: vi.fn(async () => ok({ frames: [], from: 0, totalChunks: 1 })),
    end: vi.fn(async () => ok({ ended: true, recorded: false })),
    saveOpen: vi.fn(async () => ok({ saveId: 'sv-x' })),
    saveAppend: vi.fn(async () => ok({ received: 1 })),
    saveCommit: vi.fn(async () => ok({ path: '/out/x', bytes: 1, fileName: 'x' })),
    saveAbort: vi.fn(async () => ok({ aborted: true })),
    historyList: vi.fn(async () => ok({ items: [], total: 0 })),
    historyDelete: vi.fn(async () => ok({ deleted: true })),
    canPickPath: true,
    pickPath: vi.fn(async () => null),
    canCaptureFrame: true,
    captureFrame: vi.fn(async (): Promise<CaptureFrame | null> => answeredFrame(false)),
    canSelectRegion: true,
    selectRegion: vi.fn(async (): Promise<Region | null> => null),
    hideForCapture: vi.fn(async (): Promise<void> => {}),
    tellAssistant: vi.fn(async () => {}),
  }
  return { ...base, ...overrides }
}

/** The frame the host answers for these tests: small, already cropped. */
function answeredFrame(occluded: boolean): CaptureFrame {
  return { jpeg: 'data:image/jpeg;base64,AAAA', width: 4, height: 4, occluded }
}

function renderWith(bridge: BridgeClient, node: ReactNode): ReturnType<typeof render> {
  return render(<QrsyncBridgeProvider client={bridge}>{node}</QrsyncBridgeProvider>)
}

/** jsdom has no localStorage: a fresh in-memory one stands in for the App's. */
function seedLocalStorage(): Map<string, string> {
  resetRegionStorageForTests()
  const backing = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    },
  })
  return backing
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

afterEach(cleanup)

describe('「框选区域」 — the full-screen host picker (specs/qrsync R14, E16f)', () => {
  it('is disabled without the declaration and enabled with it', () => {
    const without = renderWith(fakeBridge({ canSelectRegion: false }), <ReceiveTab />)
    expect((screen.getByRole('button', { name: '框选区域' }) as HTMLButtonElement).disabled).toBe(true)
    without.unmount()
    renderWith(fakeBridge(), <ReceiveTab />)
    expect((screen.getByRole('button', { name: '框选区域' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('clicking saves the answered region; the next poll carries it on the wire', async () => {
    const backing = seedLocalStorage()
    const pick = deferred<Region | null>()
    const bridge = fakeBridge({ selectRegion: vi.fn(() => pick.promise) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(bridge.captureFrame).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '框选区域' }))
    expect(bridge.selectRegion).toHaveBeenCalled()
    // The picker is up (the main window hidden): the App says so.
    expect(screen.getByText(/请在整屏上拖拽框选/)).toBeTruthy()
    pick.resolve({ x: 0.2, y: 0.3, w: 0.4, h: 0.2 })
    await waitFor(() => expect(screen.queryByText(/请在整屏上拖拽框选/)).toBeNull())
    expect(backing.get(REGION_STORAGE_KEY)).toBe(JSON.stringify({ x: 0.2, y: 0.3, w: 0.4, h: 0.2 }))
    // The loop resumes asking the host for exactly the picked region.
    await waitFor(() =>
      expect((bridge.captureFrame as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]).toEqual({
        x: 0.2, y: 0.3, w: 0.4, h: 0.2,
      }),
    )
  })

  it('a null answer (Esc) leaves the region and its storage untouched', async () => {
    const backing = seedLocalStorage()
    backing.set(REGION_STORAGE_KEY, JSON.stringify({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }))
    const bridge = fakeBridge()
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(bridge.captureFrame).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: '框选区域' }))
    await waitFor(() => expect(screen.queryByText(/请在整屏上拖拽框选/)).toBeNull())
    expect(backing.get(REGION_STORAGE_KEY)).toBe(JSON.stringify({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }))
    expect((bridge.captureFrame as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]).toEqual({
      x: 0.1, y: 0.1, w: 0.3, h: 0.3,
    })
  })
})

describe('window occlusion (specs/qrsync R14, E16g)', () => {
  it('an occluded:true frame shows the alert with the hide button', async () => {
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(true)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    expect(screen.getByRole('button', { name: '隐藏窗口，继续采集' })).toBeTruthy()
  })

  it('「隐藏窗口，继续采集」 hides exactly once across repeated occluded frames', async () => {
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(true)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    // Frames keep answering occluded — the hide must not fire again.
    const capture = bridge.captureFrame as ReturnType<typeof vi.fn>
    await waitFor(() => expect(capture.mock.calls.length).toBeGreaterThan(3))
    expect(bridge.hideForCapture).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    expect(bridge.hideForCapture).toHaveBeenCalledTimes(1)
  })

  it('the alert clears itself on the first occluded:false frame and never auto-restores', async () => {
    const answer = { occluded: true }
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(answer.occluded)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    answer.occluded = false
    await waitFor(() => expect(screen.queryByText('主程序窗口遮挡了识别区域')).toBeNull())
    // Only the user's click hid the window; no frame ever restores it.
    expect(bridge.hideForCapture).toHaveBeenCalledTimes(1)
    expect(bridge.hideForCapture).toHaveBeenCalledWith(true)
  })

  it('closing the capture restores the window we hid', async () => {
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(true)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    fireEvent.click(screen.getByRole('button', { name: '关闭采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(false))
    expect(bridge.hideForCapture).toHaveBeenCalledTimes(2)
  })

  it('「重新选择区域」 restores the window and clears the region', async () => {
    const backing = seedLocalStorage()
    backing.set(REGION_STORAGE_KEY, JSON.stringify({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }))
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(true)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    fireEvent.click(screen.getByRole('button', { name: '重新选择区域' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(false))
    expect(backing.has(REGION_STORAGE_KEY)).toBe(false)
  })

  it('「框选区域」 restores the window, then asks the host for a region', async () => {
    seedLocalStorage()
    const pick = deferred<Region | null>()
    const bridge = fakeBridge({
      captureFrame: vi.fn(async () => answeredFrame(true)),
      selectRegion: vi.fn(() => pick.promise),
    })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    fireEvent.click(screen.getByRole('button', { name: '框选区域' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(false))
    expect(bridge.selectRegion).toHaveBeenCalled()
    expect(screen.getByText(/请在整屏上拖拽框选/)).toBeTruthy()
    pick.resolve(null)
    await waitFor(() => expect(screen.queryByText(/请在整屏上拖拽框选/)).toBeNull())
  })

  it('nothing is hidden or restored when no frame was occluded', async () => {
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(false)) })
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    const capture = bridge.captureFrame as ReturnType<typeof vi.fn>
    await waitFor(() => expect(capture.mock.calls.length).toBeGreaterThan(2))
    expect(screen.queryByText('主程序窗口遮挡了识别区域')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '关闭采集' }))
    expect(bridge.hideForCapture).not.toHaveBeenCalled()
  })

  it('unmounting while running restores the window we hid', async () => {
    const bridge = fakeBridge({ captureFrame: vi.fn(async () => answeredFrame(true)) })
    const view = renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText('主程序窗口遮挡了识别区域')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '隐藏窗口，继续采集' }))
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(true))
    view.unmount()
    await waitFor(() => expect(bridge.hideForCapture).toHaveBeenCalledWith(false))
  })
})
