// 卡「QRSync App + host」acceptance (specs/qrsync R11 rev 2026-12-22, E15/E16):
// the host side of the screen capture — an `infinia/capture-frame` request
// answers one JPEG frame (data URL or raw bytes) for a built-in server's App
// on a host that has the capture, optionally cropped to a normalized `region`,
// and is neither declared nor answered for anybody else. Declared from cache,
// enforced per request, exactly like `infinia/pick-path` (R30a).
import { describe, expect, it, vi } from 'vitest'

import {
  CAPTURE_FRAME_METHOD,
  PICK_PATH_METHOD,
  createAppBridge,
  type CaptureFrameRegion,
  type CaptureFrameResult,
} from './bridge.js'
import { asOnmessage, fakeWindow, initialize, makeDeps } from './bridgeTestSupport.js'
import type { Hosted } from './bridgeTestSupport.js'

interface Frame {
  id?: number
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

const FRAME = { jpeg: 'data:image/jpeg;base64,/9j/4AAQ', width: 1280, height: 720, occluded: false }

/** A connected bridge whose `ui/initialize` answer is already in `posts`. */
async function connected(overrides: Partial<Parameters<typeof makeDeps>[0]> = {}): Promise<{
  deps: ReturnType<typeof makeDeps>
  hosted: Hosted
  posts: unknown[]
  post(id: number, params: unknown): Promise<Frame>
}> {
  const deps = makeDeps({ captureFrameAllowed: () => overrides.captureFrame === true, ...overrides })
  const hosted = createAppBridge(deps)
  const { target, posts } = fakeWindow()
  const { transport } = await initialize(hosted, target)
  const frames = (): Frame[] => posts as Frame[]
  const post = async (id: number, params: unknown): Promise<Frame> => {
    await asOnmessage(transport)({ jsonrpc: '2.0', id, method: CAPTURE_FRAME_METHOD, params })
    await vi.waitFor(() => expect(frames().some((frame) => frame.id === id)).toBe(true), { timeout: 5000 })
    return frames().find((frame) => frame.id === id) ?? {}
  }
  // The handshake request itself, so the tests can read the declared capabilities.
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

describe('infinia/capture-frame (S-07 R30b, specs/qrsync R11)', () => {
  it('E15: a built-in App on a host with the capture is told so at the handshake, next to the pick', async () => {
    const { posts } = await connected({
      pathPick: true,
      captureFrame: true,
      captureFrameOnce: vi.fn(async () => FRAME),
    })
    expect(experimentalOf(posts)?.['experimental']).toEqual({
      [PICK_PATH_METHOD]: {},
      [CAPTURE_FRAME_METHOD]: {},
    })
  })

  it('E15: a host without the capture declares only the pick', async () => {
    const { posts } = await connected({ pathPick: true })
    expect(experimentalOf(posts)?.['experimental']).toEqual({ [PICK_PATH_METHOD]: {} })
  })

  it('answers one validated `{jpeg, width, height}` frame for a region-less request', async () => {
    const captureFrameOnce = vi.fn(async () => FRAME)
    const { deps, post } = await connected({ captureFrame: true, captureFrameOnce })
    expect(await post(10, {})).toMatchObject({ id: 10, result: FRAME })
    expect(deps.captureFrameOnce).toHaveBeenCalledTimes(1)
    // No region in the params — the desktop grabs the whole frame.
    expect(deps.captureFrameOnce).toHaveBeenCalledWith(undefined)
    // The system frame grab needs no consent bar.
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  it('R11 rev: the App-sent region is forwarded to the capture verbatim', async () => {
    const captureFrameOnce = vi.fn(async () => FRAME)
    const { deps, post } = await connected({ captureFrame: true, captureFrameOnce })
    const region: CaptureFrameRegion = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    expect(await post(11, { region })).toMatchObject({ id: 11, result: FRAME })
    expect(deps.captureFrameOnce).toHaveBeenCalledTimes(1)
    expect(deps.captureFrameOnce).toHaveBeenCalledWith(region)
  })

  it('R11 rev: raw JPEG bytes pass through to the iframe untouched (postMessage structured clone, never JSON)', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    const { post } = await connected({
      captureFrame: true,
      captureFrameOnce: vi.fn(async () => ({ jpeg: bytes, width: 1280, height: 720, occluded: false })),
    })
    const frame = await post(12, { region: { x: 0, y: 0, w: 1, h: 1 } })
    // Identity, not a byte-keyed object: the answer rides the transport as a
    // live Uint8Array, so the App receives exactly what the desktop produced.
    expect(frame.result?.['jpeg']).toBe(bytes)
    expect(frame.result?.['width']).toBe(1280)
    expect(frame.result?.['height']).toBe(720)
    expect(frame.result?.['occluded']).toBe(false)
  })

  it('R11 rev 2026-12-22: the preload occluded flag rides through to the answer', async () => {
    const { post } = await connected({
      captureFrame: true,
      captureFrameOnce: vi.fn(async () => ({ ...FRAME, occluded: true })),
    })
    expect(await post(13, {})).toMatchObject({ id: 13, result: { occluded: true } })
  })

  it('R11 rev: a stale preload that answers without `occluded` reads as false', async () => {
    const { post } = await connected({
      captureFrame: true,
      // A preload built before the 2026-12-22 revision answers the old
      // `{jpeg, width, height}` shape — the App still gets a boolean.
      captureFrameOnce: vi.fn(async () => ({ jpeg: FRAME.jpeg, width: 1280, height: 720 }) as CaptureFrameResult),
    })
    expect(await post(14, {})).toMatchObject({ id: 14, result: { occluded: false } })
  })

  it('E16: a user server\'s App gets neither the declaration nor the method', async () => {
    const { deps, posts, post } = await connected()
    expect(experimentalOf(posts)?.['experimental']).toBeUndefined()
    expect(await post(30, {})).toMatchObject({ id: 30, error: { code: -32601, message: 'method not found' } })
    expect(deps.captureFrameOnce).not.toHaveBeenCalled()
  })

  it('a declaration the list no longer backs is refused per request', async () => {
    let served = true
    const { deps, post, posts } = await connected({
      captureFrame: true,
      captureFrameOnce: vi.fn(async () => FRAME),
      captureFrameAllowed: () => served,
    })
    expect(experimentalOf(posts)?.['experimental']).toEqual({ [CAPTURE_FRAME_METHOD]: {} })
    expect(await post(41, {})).toMatchObject({ id: 41, result: FRAME })
    served = false
    expect(await post(42, {})).toMatchObject({ id: 42, error: { code: -32601 } })
    expect(deps.captureFrameOnce).toHaveBeenCalledTimes(1)
  })

  it('before the handshake the request is refused and nothing is captured', async () => {
    const deps = makeDeps({ captureFrame: true, captureFrameAllowed: () => true })
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    const transport = hosted.transportFor(target)
    await hosted.bridge.connect(transport)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 3, method: CAPTURE_FRAME_METHOD, params: {} })
    await vi.waitFor(() => {
      expect((posts as Frame[]).find((frame) => frame.id === 3)).toMatchObject({
        id: 3,
        error: { code: -32000, message: 'capture frame before initialized' },
      })
    })
    expect(deps.captureFrameOnce).not.toHaveBeenCalled()
    await hosted.dispose()
  })

  it('a wrong shape answers -32602 "invalid capture request" and captures nothing', async () => {
    const { deps, post } = await connected({ captureFrame: true })
    // The SDK itself rejects non-object params before the handler; any object
    // with a key beyond `{}`/`region` reaches it and is refused here. A
    // `region` that is not an object with four finite numbers is malformed
    // too — a non-finite coordinate arrives as `null` through the SDK's
    // inbound parse, which the finite check also refuses.
    const malformed: unknown[] = [
      { width: 100 },
      { jpeg: 'x' },
      { kind: 'file' },
      { region: 'crop' },
      { region: { x: 0.1, y: 0.2, w: 0.3 } }, // no height
      { region: { x: null, y: 0.2, w: 0.3, h: 0.4 } }, // what NaN/∞ collapse to
      { region: { x: '0.1', y: 0.2, w: 0.3, h: 0.4 } }, // a string number
      { region: [0.1, 0.2, 0.3, 0.4] },
    ]
    for (const [index, params] of malformed.entries()) {
      expect(await post(50 + index, params)).toMatchObject({
        id: 50 + index,
        error: { code: -32602, message: 'invalid capture request' },
      })
    }
    expect(deps.captureFrameOnce).not.toHaveBeenCalled()
  })

  it('a missing or malformed frame answers -32000 "capture frame failed"', async () => {
    const bad: Array<unknown> = [
      null,
      { jpeg: 'data:image/png;base64,AAAA', width: 10, height: 10 },
      { jpeg: 'data:image/jpeg;base64,AAAA', width: 0, height: 10 },
      { jpeg: 'data:image/jpeg;base64,AAAA', width: 10 }, // no height at all
      { jpeg: 42, width: 10, height: 10 }, // neither a data URL nor bytes
      { jpeg: new Uint8Array(0), width: 10, height: 10 }, // zero-byte JPEG
    ]
    for (const [index, frame] of bad.entries()) {
      const { post } = await connected({
        captureFrame: true,
        captureFrameOnce: vi.fn(async () => frame as CaptureFrameResult | null),
      })
      expect(await post(60 + index, {})).toMatchObject({
        id: 60 + index,
        error: { code: -32000, message: 'capture frame failed' },
      })
    }
  })

  it('a platform failure answers -32000 "capture frame failed" (no Screen Recording permission)', async () => {
    const { post } = await connected({
      captureFrame: true,
      captureFrameOnce: vi.fn(async () => {
        throw new Error('CAPTURE_FAILED: screen capture returned an empty image')
      }),
    })
    expect(await post(70, {})).toMatchObject({ id: 70, error: { code: -32000, message: 'capture frame failed' } })
  })
})
