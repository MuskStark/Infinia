// 卡「QRSync App + host」acceptance (specs/qrsync R11, E15/E16): the host side
// of the screen capture — an `infinia/capture-frame` request answers one JPEG
// data URL frame for a built-in server's App on a host that has the capture,
// and is neither declared nor answered for anybody else. Declared from cache,
// enforced per request, exactly like `infinia/pick-path` (R30a).
import { describe, expect, it, vi } from 'vitest'

import { CAPTURE_FRAME_METHOD, PICK_PATH_METHOD, createAppBridge, type CaptureFrameResult } from './bridge.js'
import { asOnmessage, fakeWindow, initialize, makeDeps } from './bridgeTestSupport.js'
import type { Hosted } from './bridgeTestSupport.js'

interface Frame {
  id?: number
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

const FRAME = { jpeg: 'data:image/jpeg;base64,/9j/4AAQ', width: 1280, height: 720 }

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

  it('answers one validated `{jpeg, width, height}` frame; the params are exactly `{}`', async () => {
    const captureFrameOnce = vi.fn(async () => FRAME)
    const { deps, post } = await connected({ captureFrame: true, captureFrameOnce })
    expect(await post(10, {})).toMatchObject({ id: 10, result: FRAME })
    expect(deps.captureFrameOnce).toHaveBeenCalledTimes(1)
    // The system frame grab needs no consent bar.
    expect(deps.confirm).not.toHaveBeenCalled()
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
    // with a key beyond `{}` reaches it and is refused here.
    for (const [index, params] of [{ width: 100 }, { jpeg: 'x' }, { kind: 'file' }].entries()) {
      expect(await post(50 + index, params)).toMatchObject({
        id: 50 + index,
        error: { code: -32602, message: 'invalid capture request' },
      })
    }
    expect(deps.captureFrameOnce).not.toHaveBeenCalled()
  })

  it('a missing or malformed frame answers -32000 "capture frame failed"', async () => {
    const bad: Array<Partial<CaptureFrameResult> | null> = [
      null,
      { jpeg: 'data:image/png;base64,AAAA', width: 10, height: 10 },
      { jpeg: 'data:image/jpeg;base64,AAAA', width: 0, height: 10 },
      { jpeg: 'data:image/jpeg;base64,AAAA', width: 10 }, // no height at all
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
