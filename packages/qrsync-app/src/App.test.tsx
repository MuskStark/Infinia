import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ReactNode } from 'react'
import type { BridgeClient } from './bridge/client.js'
import type { ToolResult } from './bridge/result.js'
import type { Region } from './types.js'
import { QrsyncBridgeProvider } from './bridge/react.js'
import { ReceiveTab } from './receive/ReceiveTab.js'
import { SendTab } from './send/SendTab.js'
import { resetRegionStorageForTests } from './receive/region.js'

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
    captureFrame: vi.fn(async (_region?: Region | null): Promise<null> => null),
    canSelectRegion: true,
    selectRegion: vi.fn(async (): Promise<Region | null> => null),
    hideForCapture: vi.fn(async (): Promise<void> => {}),
    tellAssistant: vi.fn(async () => {}),
  }
  return { ...base, ...overrides }
}

function renderWith(bridge: BridgeClient, node: ReactNode): ReturnType<typeof render> {
  return render(<QrsyncBridgeProvider client={bridge}>{node}</QrsyncBridgeProvider>)
}

afterEach(cleanup)

describe('SendTab smoke (specs/qrsync R12: the entry is on the first screen)', () => {
  it('shows the bordered 选择文件 button, the manual path field and the parameters', () => {
    const bridge = fakeBridge()
    renderWith(bridge, <SendTab />)
    const pick = screen.getByRole('button', { name: '选择文件' })
    expect(pick.tagName).toBe('BUTTON')
    // R33's lesson: the entry is visible on the first screen, not behind a menu.
    expect(pick.className).toContain('qs-pickbtn')
    expect(screen.getByLabelText('文件')).toBeTruthy()
    expect(screen.getByLabelText('块大小')).toBeTruthy()
    expect(screen.getByLabelText('播放速度')).toBeTruthy()
    expect(screen.getByLabelText('纠错等级')).toBeTruthy()
    expect(screen.getByRole('button', { name: '生成二维码' })).toBeTruthy()
  })

  it('a host without the pick extension disables the native pick button', () => {
    renderWith(fakeBridge({ canPickPath: false }), <SendTab />)
    expect((screen.getByRole('button', { name: '选择文件' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('text mode asks for the text; a prepare call opens the ready card', async () => {
    const bridge = fakeBridge({
      prepare: vi.fn(async () => ({
        ok: true as const,
        data: {
          transferId: 'qs-0a1b2c3d4e5f',
          fileName: 'note.txt',
          rawSize: 5,
          deflateSize: 9,
          totalChunks: 1,
          chunkSize: 600,
          sha256: 'a'.repeat(64),
        },
      })),
    })
    renderWith(bridge, <SendTab />)
    fireEvent.click(screen.getByRole('button', { name: '文本' }))
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'note.txt' } })
    fireEvent.change(screen.getByLabelText('文本'), { target: { value: 'hello, air-gapped world' } })
    fireEvent.click(screen.getByRole('button', { name: '生成二维码' }))
    await waitFor(() => expect(screen.getByText('会话已就绪')).toBeTruthy())
    // The ready card: sizes, chunks, the SHA-256 prefix and the ETA (R12).
    expect(screen.getByText('a'.repeat(16))).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始播放' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '放弃' })).toBeTruthy()
  })
})

describe('ReceiveTab smoke (specs/qrsync R14)', () => {
  it('offers both sources; the screen source needs the capture extension', () => {
    const bridge = fakeBridge()
    renderWith(bridge, <ReceiveTab />)
    expect(screen.getByRole('button', { name: '捕获屏幕区域' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '截图识别' })).toBeTruthy()
    expect(screen.getByText(/框住对端播放二维码的窗口位置/)).toBeTruthy()
    expect(screen.getByText(/传输历史（0）/)).toBeTruthy()
  })

  it('the capture button is off without the extension; history opens and stays empty', async () => {
    const bridge = fakeBridge({ canCaptureFrame: false })
    renderWith(bridge, <ReceiveTab />)
    expect((screen.getByRole('button', { name: '捕获屏幕区域' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /传输历史/ }))
    await waitFor(() => expect(screen.getByText('暂无记录。完成一次发送或接收后在这里查看。')).toBeTruthy())
    expect(bridge.historyList).toHaveBeenCalled()
  })

  it('screenshots mode shows the file input and the decoding note', () => {
    renderWith(fakeBridge(), <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '截图识别' }))
    const input = document.querySelector('input[type="file"]')
    expect(input).not.toBeNull()
    expect(input?.getAttribute('accept')).toBe('image/*')
  })

  it('the screen loop polls the host with the selected region on the wire (R11/R14)', async () => {
    const bridge = fakeBridge()
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(bridge.captureFrame).toHaveBeenCalled())
    // No region selected → the region param is absent (null), not a crop.
    expect((bridge.captureFrame as Mock).mock.calls[0]?.[0]).toBeNull()
  })

  it('「重新选择区域」 drops a saved region and the next polls ask for the whole screen (R14)', async () => {
    // jsdom here has no localStorage: a fresh in-memory one stands in for the App's.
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
    backing.set('infinia.qrsync.region', JSON.stringify({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 }))
    const bridge = fakeBridge()
    renderWith(bridge, <ReceiveTab />)
    fireEvent.click(screen.getByRole('button', { name: '捕获屏幕区域' }))
    await waitFor(() => expect(screen.getByText(/仅识别所选区域/)).toBeTruthy())
    await waitFor(() => expect(bridge.captureFrame).toHaveBeenCalled())
    expect((bridge.captureFrame as Mock).mock.calls[0]?.[0]).toEqual({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 })
    const before = (bridge.captureFrame as Mock).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '重新选择区域' }))
    await waitFor(() => expect((bridge.captureFrame as Mock).mock.calls.length).toBeGreaterThan(before))
    expect((bridge.captureFrame as Mock).mock.calls.at(-1)?.[0]).toBeNull()
    expect(backing.has('infinia.qrsync.region')).toBe(false)
    await waitFor(() => expect(screen.queryByRole('button', { name: '重新选择区域' })).toBeNull())
  })
})
