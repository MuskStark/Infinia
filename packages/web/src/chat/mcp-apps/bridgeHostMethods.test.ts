// 卡「QRSync App + host」acceptance (specs/qrsync R11 rev 2026-12-22, E15/E16,
// E16f/E16g): the host side of the desktop shell's two new extensions —
// `infinia/select-region` (the full-screen overlay drag, which may stay
// pending for minutes) and `infinia/hide-for-capture` (hide/restore the main
// window while frames are taken). Declared from cache, enforced per request,
// exactly like `infinia/pick-path` (R30a) and `infinia/capture-frame` (R30b).
import { describe, expect, it, vi } from 'vitest'

import {
  CAPTURE_FRAME_METHOD,
  HIDE_FOR_CAPTURE_METHOD,
  PICK_PATH_METHOD,
  SELECT_REGION_METHOD,
  createAppBridge,
  type SelectRegionAnswer,
} from './bridge.js'
import { asOnmessage, fakeWindow, initialize, makeDeps } from './bridgeTestSupport.js'
import type { Hosted } from './bridgeTestSupport.js'

interface Frame {
  id?: number
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

const REGION = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }

/** A connected bridge whose `ui/initialize` answer is already in `posts`. */
async function connected(overrides: Partial<Parameters<typeof makeDeps>[0]> = {}): Promise<{
  deps: ReturnType<typeof makeDeps>
  hosted: Hosted
  posts: unknown[]
  post(id: number, method: string, params: unknown): Promise<Frame>
}> {
  const deps = makeDeps({
    selectRegionAllowed: () => overrides.selectRegion === true,
    hideForCaptureAllowed: () => overrides.hideForCapture === true,
    ...overrides,
  })
  const hosted = createAppBridge(deps)
  const { target, posts } = fakeWindow()
  const { transport } = await initialize(hosted, target)
  const frames = (): Frame[] => posts as Frame[]
  const post = async (id: number, method: string, params: unknown): Promise<Frame> => {
    await asOnmessage(transport)({ jsonrpc: '2.0', id, method, params })
    await vi.waitFor(() => expect(frames().some((frame) => frame.id === id)).toBe(true), { timeout: 5000 })
    return frames().find((frame) => frame.id === id) ?? {}
  }
  await asOnmessage(transport)({
    jsonrpc: '2.0',
    id: 1,
    method: 'ui/initialize',
    params: { protocolVersion: '2025-11-21', appInfo: { name: 'app', version: '1.0.0' }, appCapabilities: {} },
  })
  await vi.waitFor(() => expect(frames().some((frame) => frame.id === 1)).toBe(true), { timeout: 5000 })
  return { deps, hosted, posts, post }
}

const experimentalOf = (posts: unknown[]): Record<string, unknown> | undefined => {
  const result = (posts as Frame[]).find((frame) => frame.id === 1)?.result
  return result?.['hostCapabilities'] as Record<string, unknown> | undefined
}

describe('infinia/select-region (specs/qrsync R11 rev 2026-12-22, E16f)', () => {
  it('E15: a host with the overlay declares it next to the pick and the capture', async () => {
    const { posts } = await connected({
      pathPick: true,
      captureFrame: true,
      selectRegion: true,
      hideForCapture: true,
    })
    expect(experimentalOf(posts)?.['experimental']).toEqual({
      [PICK_PATH_METHOD]: {},
      [CAPTURE_FRAME_METHOD]: {},
      [SELECT_REGION_METHOD]: {},
      [HIDE_FOR_CAPTURE_METHOD]: {},
    })
  })

  it('a host without the overlay declares neither new extension and answers -32601', async () => {
    const { deps, posts, post } = await connected({ captureFrame: true })
    expect(experimentalOf(posts)?.['experimental']).toEqual({ [CAPTURE_FRAME_METHOD]: {} })
    expect(await post(10, SELECT_REGION_METHOD, {})).toMatchObject({
      id: 10,
      error: { code: -32601, message: 'method not found' },
    })
    expect(deps.selectRegionOnce).not.toHaveBeenCalled()
  })

  it('answers the dragged normalized region for `{}` params', async () => {
    const selectRegionOnce = vi.fn(async () => ({ region: REGION }) as SelectRegionAnswer)
    const { deps, post } = await connected({ selectRegion: true, selectRegionOnce })
    expect(await post(11, SELECT_REGION_METHOD, {})).toMatchObject({ id: 11, result: { region: REGION } })
    expect(deps.selectRegionOnce).toHaveBeenCalledTimes(1)
    expect(deps.selectRegionOnce).toHaveBeenCalledWith()
    // The overlay is the user's consent: no confirm bar.
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  it('a declaration the list no longer backs is refused per request', async () => {
    let served = true
    const { deps, posts, post } = await connected({
      selectRegion: true,
      selectRegionAllowed: () => served,
      selectRegionOnce: vi.fn(async () => ({ region: REGION }) as SelectRegionAnswer),
    })
    expect(experimentalOf(posts)?.['experimental']).toEqual({ [SELECT_REGION_METHOD]: {} })
    expect(await post(12, SELECT_REGION_METHOD, {})).toMatchObject({ id: 12, result: { region: REGION } })
    served = false
    expect(await post(13, SELECT_REGION_METHOD, {})).toMatchObject({ id: 13, error: { code: -32601 } })
    expect(deps.selectRegionOnce).toHaveBeenCalledTimes(1)
  })

  it('before the handshake the request is refused and no overlay opens', async () => {
    const deps = makeDeps({ selectRegion: true, selectRegionAllowed: () => true })
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const transport = hosted.transportFor(target)
    await hosted.bridge.connect(transport)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 14, method: SELECT_REGION_METHOD, params: {} })
    await vi.waitFor(() => {
      expect((posts as Frame[]).find((frame) => frame.id === 14)).toMatchObject({
        id: 14,
        error: { code: -32000, message: 'select region before initialized' },
      })
    })
    expect(deps.selectRegionOnce).not.toHaveBeenCalled()
    await hosted.dispose()
  })

  it('a drag may take minutes: no request timeout cuts it off', async () => {
    let release!: (answer: SelectRegionAnswer) => void
    const pending = new Promise<SelectRegionAnswer>((resolve) => {
      release = resolve
    })
    const deps = makeDeps({
      selectRegion: true,
      selectRegionAllowed: () => true,
      selectRegionOnce: vi.fn(() => pending),
      // The handshake timer at its shortest; a long drag must outlive it.
      timeoutMs: 20,
    })
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const { transport } = await initialize(hosted, target)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 15, method: SELECT_REGION_METHOD, params: {} })
    // Well past the 20 ms handshake budget — the answer only goes out once the
    // user (never) finishes the drag, and the card never times out meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(deps.onTimeout).not.toHaveBeenCalled()
    expect((posts as Frame[]).some((frame) => frame.id === 15)).toBe(false)
    release({ region: REGION })
    await vi.waitFor(() => expect((posts as Frame[]).some((frame) => frame.id === 15)).toBe(true), { timeout: 5000 })
    expect((posts as Frame[]).find((frame) => frame.id === 15)).toMatchObject({ id: 15, result: { region: REGION } })
    await hosted.dispose()
  })

  it('an Esc cancel passes `region: null` through unchanged', async () => {
    const { post } = await connected({
      selectRegion: true,
      selectRegionOnce: vi.fn(async () => ({ region: null }) as SelectRegionAnswer),
    })
    expect(await post(16, SELECT_REGION_METHOD, {})).toMatchObject({ id: 16, result: { region: null } })
  })

  it('a region answer that is not four finite in-range numbers answers null, not a crash (E16f)', async () => {
    const bad: Array<unknown> = [
      {},
      { region: 3 },
      { region: { x: 0.1, y: 0.2, w: 0.3 } }, // no height
      { region: { x: 0.1, y: 0.2, w: 0.3, h: '0.4' } }, // a string number
      { region: { x: null, y: 0.2, w: 0.3, h: 0.4 } }, // what NaN/∞ collapse to
      { region: { x: 1.5, y: 0.2, w: 0.3, h: 0.4 } }, // out of the normalized range
      { region: { x: 0.1, y: 0.2, w: 0, h: 0.4 } }, // an empty drag
      { region: { x: 0.1, y: 0.2, w: 0.3, h: 1.2 } },
      { region: [0.1, 0.2, 0.3, 0.4] },
    ]
    for (const [index, answer] of bad.entries()) {
      const { post } = await connected({
        selectRegion: true,
        selectRegionOnce: vi.fn(async () => answer as SelectRegionAnswer),
      })
      expect(await post(20 + index, SELECT_REGION_METHOD, {})).toMatchObject({
        id: 20 + index,
        result: { region: null },
      })
    }
  })

  it('the whole-display drag and the normalized edges pass through', async () => {
    for (const [index, region] of [
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 0.5, y: 0.5, w: 0.25, h: 0.5 },
    ].entries()) {
      const { post } = await connected({
        selectRegion: true,
        selectRegionOnce: vi.fn(async () => ({ region }) as SelectRegionAnswer),
      })
      expect(await post(30 + index, SELECT_REGION_METHOD, {})).toMatchObject({
        id: 30 + index,
        result: { region },
      })
    }
  })

  it('a stale bridge without selectRegion answers -32000 "select region failed"', async () => {
    const { deps, post } = await connected({ selectRegion: true, selectRegionOnce: vi.fn(async () => null) })
    expect(await post(32, SELECT_REGION_METHOD, {})).toMatchObject({
      id: 32,
      error: { code: -32000, message: 'select region failed' },
    })
    expect(deps.selectRegionOnce).toHaveBeenCalledTimes(1)
  })

  it('a platform failure answers -32000 "select region failed"', async () => {
    const { post } = await connected({
      selectRegion: true,
      selectRegionOnce: vi.fn(async () => {
        throw new Error('SELECT_REGION_FAILED: the overlay window was closed')
      }),
    })
    expect(await post(33, SELECT_REGION_METHOD, {})).toMatchObject({
      id: 33,
      error: { code: -32000, message: 'select region failed' },
    })
  })
})

describe('infinia/hide-for-capture (specs/qrsync R11 rev 2026-12-22, E16g)', () => {
  it('E15: declared next to its siblings when the host has it', async () => {
    const { posts } = await connected({ captureFrame: true, hideForCapture: true })
    expect(experimentalOf(posts)?.['experimental']).toEqual({
      [CAPTURE_FRAME_METHOD]: {},
      [HIDE_FOR_CAPTURE_METHOD]: {},
    })
  })

  it('E16g: `{hidden: true}` hides and `{hidden: false}` restores, answering `{}`', async () => {
    const hideForCaptureOnce = vi.fn(async () => ({}))
    const { deps, post } = await connected({ hideForCapture: true, hideForCaptureOnce })
    expect(await post(40, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({ id: 40, result: {} })
    expect(await post(41, HIDE_FOR_CAPTURE_METHOD, { hidden: false })).toMatchObject({ id: 41, result: {} })
    expect(deps.hideForCaptureOnce).toHaveBeenCalledTimes(2)
    expect(deps.hideForCaptureOnce).toHaveBeenNthCalledWith(1, true)
    expect(deps.hideForCaptureOnce).toHaveBeenNthCalledWith(2, false)
  })

  it('a host without the method declares nothing and answers -32601', async () => {
    const { deps, posts, post } = await connected({ captureFrame: true })
    expect(experimentalOf(posts)?.['experimental']).toEqual({ [CAPTURE_FRAME_METHOD]: {} })
    expect(await post(42, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({
      id: 42,
      error: { code: -32601, message: 'method not found' },
    })
    expect(deps.hideForCaptureOnce).not.toHaveBeenCalled()
  })

  it('a declaration the list no longer backs is refused per request', async () => {
    let served = true
    const { deps, post } = await connected({
      hideForCapture: true,
      hideForCaptureAllowed: () => served,
      hideForCaptureOnce: vi.fn(async () => ({})),
    })
    expect(await post(43, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({ id: 43, result: {} })
    served = false
    expect(await post(44, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({ id: 44, error: { code: -32601 } })
    expect(deps.hideForCaptureOnce).toHaveBeenCalledTimes(1)
  })

  it('before the handshake the request is refused and the window stays put', async () => {
    const deps = makeDeps({ hideForCapture: true, hideForCaptureAllowed: () => true })
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const transport = hosted.transportFor(target)
    await hosted.bridge.connect(transport)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 45, method: HIDE_FOR_CAPTURE_METHOD, params: { hidden: true } })
    await vi.waitFor(() => {
      expect((posts as Frame[]).find((frame) => frame.id === 45)).toMatchObject({
        id: 45,
        error: { code: -32000, message: 'hide for capture before initialized' },
      })
    })
    expect(deps.hideForCaptureOnce).not.toHaveBeenCalled()
    await hosted.dispose()
  })

  it('anything beyond `{hidden: boolean}` answers -32602 and hides nothing', async () => {
    const { deps, post } = await connected({ hideForCapture: true })
    const malformed: unknown[] = [
      {},
      { hidden: 'yes' },
      { hidden: 1 },
      { hidden: null },
      { hidden: true, immediate: false },
    ]
    for (const [index, params] of malformed.entries()) {
      expect(await post(50 + index, HIDE_FOR_CAPTURE_METHOD, params)).toMatchObject({
        id: 50 + index,
        error: { code: -32602, message: 'invalid hide-for-capture request' },
      })
    }
    expect(deps.hideForCaptureOnce).not.toHaveBeenCalled()
  })

  it('a stale bridge or a platform failure answers -32000 "hide for capture failed"', async () => {
    const stale = await connected({ hideForCapture: true, hideForCaptureOnce: vi.fn(async () => null) })
    expect(await stale.post(56, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({
      id: 56,
      error: { code: -32000, message: 'hide for capture failed' },
    })
    const failing = await connected({
      hideForCapture: true,
      hideForCaptureOnce: vi.fn(async () => {
        throw new Error('HIDE_FAILED: the main process rejected the request')
      }),
    })
    expect(await failing.post(57, HIDE_FOR_CAPTURE_METHOD, { hidden: true })).toMatchObject({
      id: 57,
      error: { code: -32000, message: 'hide for capture failed' },
    })
  })
})
