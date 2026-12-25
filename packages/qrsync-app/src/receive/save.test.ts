import { describe, expect, it, vi } from 'vitest'
import { saveReceived, saveThroughHost, SAVE_SLICE_BYTES, type SaveEnvironment } from './save.js'
import type { BridgeClient, InitialCall } from '../bridge/client.js'
import type { ToolResult } from '../bridge/result.js'
import type { CaptureFrame, HistoryItem, Region } from '../types.js'

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

/** A fake bridge recording the save calls; the rest of the surface throws. */
function fakeBridge(): BridgeClient & { calls: Array<{ tool: string; args: Record<string, unknown> }> } {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  let sliceIndex = 0
  const bridge: BridgeClient = {
    ready: true,
    locale: 'zh',
    theme: 'light',
    initial: null,
    canPickPath: false,
    canCaptureFrame: false,
    prepare: vi.fn(async () => ok({})),
    frames: vi.fn(async () => ok({})),
    end: vi.fn(async () => ok({})),
    saveOpen: vi.fn(async (args) => {
      calls.push({ tool: 'save_open', args })
      return ok({ saveId: 'sv-0a1b2c3d4e5f' })
    }),
    saveAppend: vi.fn(async (args) => {
      calls.push({ tool: 'save_append', args })
      sliceIndex += 1
      return ok({ saveId: 'sv-0a1b2c3d4e5f', received: sliceIndex * SAVE_SLICE_BYTES })
    }),
    saveCommit: vi.fn(async (args) => {
      calls.push({ tool: 'save_commit', args })
      return ok({ path: '/Users/u/out/report.txt', bytes: 5, fileName: 'report.txt' })
    }),
    saveAbort: vi.fn(async () => ok({ aborted: true })),
    historyList: vi.fn(async () => ok({ items: [], total: 0 })),
    historyDelete: vi.fn(async () => ok({ deleted: true })),
    pickPath: vi.fn(async () => null),
    captureFrame: vi.fn(async (): Promise<CaptureFrame | null> => null),
    canSelectRegion: false,
    selectRegion: vi.fn(async (): Promise<Region | null> => null),
    hideForCapture: vi.fn(async (): Promise<void> => {}),
    tellAssistant: vi.fn(async () => {}),
  }
  return Object.assign(bridge, { calls }) as BridgeClient & { calls: Array<{ tool: string; args: Record<string, unknown> }> }
}

function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, data }
}

function environment(overrides: Partial<SaveEnvironment> = {}): SaveEnvironment & { downloads: string[] } {
  const env: SaveEnvironment & { downloads: string[] } = {
    pickDirectory: vi.fn(async () => null),
    manualDirectory: '',
    downloadBlob: vi.fn((_bytes: Uint8Array, fileName: string) => {
      env.downloads.push(fileName)
    }),
    downloads: [],
  }
  return { ...env, ...overrides } as SaveEnvironment & { downloads: string[] }
}

describe('saveThroughHost (R7, E12)', () => {
  it('opens, appends in ≤ 384 KiB raw slices, and commits into the directory', async () => {
    const bridge = fakeBridge()
    const bytes = utf8('hello')
    const outcome = await saveThroughHost(bridge, {
      fileName: 'report.txt',
      bytes,
      sha256: 'a'.repeat(64),
      directory: '/Users/u/out',
    })
    expect(outcome).toEqual({ kind: 'saved', path: '/Users/u/out/report.txt', bytes: 5 })
    expect(bridge.calls[0]).toMatchObject({ tool: 'save_open', args: { fileName: 'report.txt', size: 5 } })
    expect(bridge.calls[1]).toMatchObject({ tool: 'save_append', args: { saveId: 'sv-0a1b2c3d4e5f' } })
    const appended = (bridge.calls[1]?.args['dataBase64'] as string) ?? ''
    expect(atob(appended)).toBe('hello')
    expect(bridge.calls[2]).toMatchObject({ tool: 'save_commit', args: { directory: '/Users/u/out' } })
  })

  it('slices a large payload into 384 KiB raw chunks', async () => {
    const bridge = fakeBridge()
    const bytes = new Uint8Array(SAVE_SLICE_BYTES * 2 + 10).fill(7)
    await saveThroughHost(bridge, { fileName: 'big.bin', bytes, directory: '/out' })
    const appends = bridge.calls.filter((call) => call.tool === 'save_append')
    expect(appends).toHaveLength(3)
    const last = appends[2]?.args['dataBase64'] as string
    expect(Buffer.from(last, 'base64').length).toBe(10)
  })

  it('a failing step answers the server\'s code; nothing pretends to be saved', async () => {
    const bridge = fakeBridge()
    bridge.saveCommit = vi.fn(async (): Promise<ToolResult> => ({ ok: false, code: 'SHA256_MISMATCH', message: 'nope' }))
    const outcome = await saveThroughHost(bridge, { fileName: 'x', bytes: utf8('a'), directory: '/out' })
    expect(outcome).toMatchObject({ kind: 'failed', code: 'SHA256_MISMATCH' })
  })
})

describe('saveReceived (R15; card: pick → manual → browser download)', () => {
  it('commits into the directory the picker chose', async () => {
    const bridge = fakeBridge()
    const env = environment({ pickDirectory: vi.fn(async () => '/Users/u/picked') })
    const outcome = await saveReceived(bridge, { fileName: 'x.txt', bytes: utf8('hello') }, env)
    expect(outcome).toEqual({ kind: 'saved', path: '/Users/u/out/report.txt', bytes: 5 })
    expect(bridge.calls[2]?.args['directory']).toBe('/Users/u/picked')
    expect(env.downloadBlob).not.toHaveBeenCalled()
  })

  it('falls back to the manual directory input when no picker ran', async () => {
    const bridge = fakeBridge()
    const env = environment({ manualDirectory: ' out ' })
    await saveReceived(bridge, { fileName: 'x.txt', bytes: utf8('hello') }, env)
    expect(bridge.calls[2]?.args['directory']).toBe('out')
  })

  it('a typed directory wins and never opens the system picker (real-host regression)', async () => {
    const bridge = fakeBridge()
    const env = environment({ pickDirectory: vi.fn(async () => '/Users/u/picked'), manualDirectory: ' /tmp/out ' })
    const outcome = await saveReceived(bridge, { fileName: 'x.txt', bytes: utf8('hello') }, env)
    expect(outcome.kind).toBe('saved')
    expect(env.pickDirectory).not.toHaveBeenCalled()
    expect(bridge.calls[2]?.args['directory']).toBe('/tmp/out')
  })

  it('downloads through a Blob URL when neither picker nor manual path exists', async () => {
    const bridge = fakeBridge()
    const env = environment()
    const outcome = await saveReceived(bridge, { fileName: 'x.txt', bytes: utf8('hello') }, env)
    expect(outcome).toEqual({ kind: 'downloaded', fileName: 'x.txt', bytes: 5 })
    expect(env.downloadBlob).toHaveBeenCalledTimes(1)
    expect(bridge.calls).toHaveLength(0)
  })

  it('a picker cancel with no manual input also downloads', async () => {
    const bridge = fakeBridge()
    const env = environment({ pickDirectory: vi.fn(async () => null) })
    const outcome = await saveReceived(bridge, { fileName: 'x.txt', bytes: utf8('hello') }, env)
    expect(outcome).toMatchObject({ kind: 'downloaded' })
  })
})
