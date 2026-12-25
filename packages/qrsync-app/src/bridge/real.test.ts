import { describe, expect, it, vi } from 'vitest'
import type { App } from '@modelcontextprotocol/ext-apps'
import {
  CAPTURE_FRAME_METHOD,
  createAppBridgeClient,
  HIDE_FOR_CAPTURE_METHOD,
  PICK_PATH_METHOD,
  SELECT_REGION_METHOD,
} from './real.js'
import { preparedOf } from './client.js'

/** A minimal fake of the official `App`: only what attach, markConnected and the extensions touch. */
function fakeApp(options: { experimental?: unknown; request?: (...args: unknown[]) => Promise<unknown> } = {}): App {
  return {
    addEventListener: vi.fn(),
    getHostContext: () => undefined,
    getHostCapabilities: () => ({ experimental: options.experimental }),
    request: options.request ?? (() => Promise.resolve({ path: null })),
  } as unknown as App
}

function connectedClient(options: { experimental?: unknown; request?: (...args: unknown[]) => Promise<unknown> } = {}, onChange?: () => void) {
  const client = createAppBridgeClient(onChange)
  client.attach(fakeApp(options))
  client.markConnected()
  return client
}

describe('handshake flags (specs/qrsync R11, S-07 R30a/R30b)', () => {
  it('canPickPath and canCaptureFrame start false before the handshake', () => {
    const client = createAppBridgeClient()
    expect(client.canPickPath).toBe(false)
    expect(client.canCaptureFrame).toBe(false)
    expect(client.canSelectRegion).toBe(false)
    expect(client.ready).toBe(false)
  })

  it('E15: both flags follow the declared experimental entries exactly', () => {
    expect(
      connectedClient({ experimental: { [PICK_PATH_METHOD]: {}, [CAPTURE_FRAME_METHOD]: {} } }),
    ).toMatchObject({ canPickPath: true, canCaptureFrame: true })
    expect(connectedClient({ experimental: { [PICK_PATH_METHOD]: {} } })).toMatchObject({
      canPickPath: true,
      canCaptureFrame: false,
    })
    expect(connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: true } })).toMatchObject({
      canPickPath: false,
      canCaptureFrame: false,
    })
    expect(connectedClient({})).toMatchObject({ canPickPath: false, canCaptureFrame: false })
  })

  it('E16f: canSelectRegion is true iff the handshake declares infinia/select-region', () => {
    const desktop = { [CAPTURE_FRAME_METHOD]: {}, [SELECT_REGION_METHOD]: {}, [HIDE_FOR_CAPTURE_METHOD]: {} }
    expect(connectedClient({ experimental: desktop })).toMatchObject({
      canCaptureFrame: true,
      canSelectRegion: true,
    })
    expect(connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: {} } })).toMatchObject({
      canCaptureFrame: true,
      canSelectRegion: false,
    })
  })
})

describe('pickPath', () => {
  it('a file pick carries an accept list, a directory pick none; the chosen path crosses', async () => {
    const request = vi.fn((_request: unknown, _schema: unknown) => Promise.resolve({ path: '/Users/u/报告.txt' }))
    const client = connectedClient({ experimental: { [PICK_PATH_METHOD]: {} }, request })
    await expect(client.pickPath('file')).resolves.toBe('/Users/u/报告.txt')
    expect(request.mock.calls[0]?.[0]).toMatchObject({ method: PICK_PATH_METHOD, params: { kind: 'file' } })
    await expect(client.pickPath('directory')).resolves.toBe('/Users/u/报告.txt')
    expect(request.mock.calls[1]?.[0]).toMatchObject({ method: PICK_PATH_METHOD, params: { kind: 'directory' } })
  })

  it('a rejection or a malformed answer reads as cancelled (null)', async () => {
    const client = connectedClient({ request: () => Promise.reject(new Error('method not found')) })
    await expect(client.pickPath('directory')).resolves.toBeNull()
    const malformed = connectedClient({ request: () => Promise.resolve({ path: 7 }) })
    await expect(malformed.pickPath('file')).resolves.toBeNull()
  })
})

describe('captureFrame (specs/qrsync R11, revision 2026-12-22)', () => {
  it('sends `{}` params and returns the validated frame', async () => {
    const frame = { jpeg: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, occluded: false }
    const request = vi.fn((_request: unknown, _schema: unknown) => Promise.resolve(frame))
    const client = connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: {} }, request })
    await expect(client.captureFrame()).resolves.toEqual(frame)
    expect(request.mock.calls[0]?.[0]).toEqual({ method: CAPTURE_FRAME_METHOD, params: {} })
  })

  it('no region and an explicit null both send `{}` — the host answers the full frame', async () => {
    const request = vi.fn((_request: unknown, _schema: unknown) =>
      Promise.resolve({ jpeg: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720 }))
    const client = connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: {} }, request })
    await client.captureFrame()
    await client.captureFrame(null)
    expect(request.mock.calls[0]?.[0]).toEqual({ method: CAPTURE_FRAME_METHOD, params: {} })
    expect(request.mock.calls[1]?.[0]).toEqual({ method: CAPTURE_FRAME_METHOD, params: {} })
  })

  it('sends the selected region on the wire, normalized {x, y, w, h}', async () => {
    const request = vi.fn((_request: unknown, _schema: unknown) =>
      Promise.resolve({ jpeg: 'data:image/jpeg;base64,AAAA', width: 756, height: 600 }))
    const client = connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: {} }, request })
    await expect(client.captureFrame({ x: 0.1, y: 0.2, w: 0.25, h: 0.5 })).resolves.toBeTruthy()
    expect(request.mock.calls[0]?.[0]).toEqual({
      method: CAPTURE_FRAME_METHOD,
      params: { region: { x: 0.1, y: 0.2, w: 0.25, h: 0.5 } },
    })
  })

  it('accepts raw JPEG bytes as well as a data URL; a non-string/byte jpeg is null', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const request = vi.fn((_request: unknown, _schema: unknown) =>
      Promise.resolve({ jpeg: bytes, width: 640, height: 480 }))
    const client = connectedClient({ experimental: { [CAPTURE_FRAME_METHOD]: {} }, request })
    await expect(client.captureFrame()).resolves.toEqual({ jpeg: bytes, width: 640, height: 480, occluded: false })
    const wrong = connectedClient({ request: () => Promise.resolve({ jpeg: 42, width: 640, height: 480 }) })
    await expect(wrong.captureFrame()).resolves.toBeNull()
  })

  it('occluded crosses when true and defaults to false when missing or not a boolean', async () => {
    const occluded = connectedClient({
      request: () => Promise.resolve({ jpeg: 'data:image/jpeg;base64,AAAA', width: 10, height: 10, occluded: true }),
    })
    await expect(occluded.captureFrame()).resolves.toMatchObject({ occluded: true })
    const missing = connectedClient({
      request: () => Promise.resolve({ jpeg: 'data:image/jpeg;base64,AAAA', width: 10, height: 10 }),
    })
    await expect(missing.captureFrame()).resolves.toMatchObject({ occluded: false })
    const junk = connectedClient({
      request: () => Promise.resolve({ jpeg: 'data:image/jpeg;base64,AAAA', width: 10, height: 10, occluded: 'yes' }),
    })
    await expect(junk.captureFrame()).resolves.toMatchObject({ occluded: false })
  })

  it('a rejection (no Screen Recording permission) or a malformed answer is null', async () => {
    const denied = connectedClient({ request: () => Promise.reject(new Error('-32000: capture frame failed')) })
    await expect(denied.captureFrame()).resolves.toBeNull()
    for (const answer of [{}, { jpeg: 'data:image/jpeg;base64,AAAA', width: 0, height: 10 }, null]) {
      const client = connectedClient({ request: () => Promise.resolve(answer) })
      await expect(client.captureFrame()).resolves.toBeNull()
    }
  })
})

describe('selectRegion (specs/qrsync R11, revision 2026-12-22; E16f)', () => {
  it('asks `{}` params and returns the dragged normalized region', async () => {
    const region = { x: 0.25, y: 0.5, w: 0.3, h: 0.2 }
    const request = vi.fn((_request: unknown, _schema: unknown) => Promise.resolve({ region }))
    const client = connectedClient({ experimental: { [SELECT_REGION_METHOD]: {} }, request })
    await expect(client.selectRegion()).resolves.toEqual(region)
    expect(request.mock.calls[0]?.[0]).toEqual({ method: SELECT_REGION_METHOD, params: {} })
  })

  it('Esc / a click on blank space answers `{region: null}` → null', async () => {
    const client = connectedClient({ request: () => Promise.resolve({ region: null }) })
    await expect(client.selectRegion()).resolves.toBeNull()
  })

  it('a denial, a stale host or a malformed answer all read as cancelled (null)', async () => {
    const denied = connectedClient({ request: () => Promise.reject(new Error('method not found')) })
    await expect(denied.selectRegion()).resolves.toBeNull()
    for (const answer of [
      {},
      { region: 7 },
      { region: { x: 0.1, y: 0.2, w: 0.3 } },
      { region: { x: Number.NaN, y: 0.2, w: 0.3, h: 0.3 } },
      { region: [0.1, 0.2, 0.3, 0.3] },
      null,
    ]) {
      const client = connectedClient({ request: () => Promise.resolve(answer) })
      await expect(client.selectRegion()).resolves.toBeNull()
    }
  })
})

describe('hideForCapture (specs/qrsync R11, revision 2026-12-22; E16g)', () => {
  it('sends `{hidden: true}` to hide and `{hidden: false}` to restore', async () => {
    const request = vi.fn((_request: unknown, _schema: unknown) => Promise.resolve({}))
    const client = connectedClient({ experimental: { [HIDE_FOR_CAPTURE_METHOD]: {} }, request })
    await expect(client.hideForCapture(true)).resolves.toBeUndefined()
    await expect(client.hideForCapture(false)).resolves.toBeUndefined()
    expect(request.mock.calls[0]?.[0]).toEqual({ method: HIDE_FOR_CAPTURE_METHOD, params: { hidden: true } })
    expect(request.mock.calls[1]?.[0]).toEqual({ method: HIDE_FOR_CAPTURE_METHOD, params: { hidden: false } })
  })

  it('never throws — a denial or a malformed answer resolves quietly', async () => {
    const denied = connectedClient({ request: () => Promise.reject(new Error('-32000: hide failed')) })
    await expect(denied.hideForCapture(true)).resolves.toBeUndefined()
    const junk = connectedClient({ request: () => Promise.resolve(null) })
    await expect(junk.hideForCapture(false)).resolves.toBeUndefined()
  })
})

describe('initial replay (S-07 R27; card: start from a model prepare)', () => {
  it('publishes the tool-input/tool-result pair with the tool name of the context', async () => {
    const listeners = new Map<string, (params: unknown) => void>()
    const app = {
      addEventListener: vi.fn((name: string, handler: (params: unknown) => void) => listeners.set(name, handler)),
      getHostContext: () => ({ toolInfo: { tool: { name: 'prepare' } } }),
      getHostCapabilities: () => ({}),
    } as unknown as App
    const client = createAppBridgeClient()
    client.attach(app)
    expect(client.initial).toBeNull()
    listeners.get('toolinput')?.({ arguments: { text: 'hello' } })
    expect(client.initial).toBeNull()
    listeners.get('toolresult')?.({
      content: [{ type: 'text', text: '{}' }],
      structuredContent: { transferId: 'qs-0a1b2c3d4e5f', fileName: 'note.txt', totalChunks: 1 },
      isError: false,
    })
    expect(client.initial).toMatchObject({
      tool: 'prepare',
      input: { text: 'hello' },
      result: { ok: true, data: { transferId: 'qs-0a1b2c3d4e5f' } },
    })
  })

  it('inferTool recognises a prepare result by its transferId', async () => {
    const { inferTool } = await import('./result.js')
    expect(inferTool({ ok: true, data: { transferId: 'qs-x' } }, {})).toBe('prepare')
    expect(inferTool({ ok: false, code: 'X', message: '' }, { path: '/a' })).toBe('prepare')
    expect(inferTool({ ok: true, data: {} }, {})).toBeNull()
  })
})

describe('tool args shaping', () => {
  it('prepare forwards exactly the given keys', async () => {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const app = {
      addEventListener: vi.fn(),
      getHostContext: () => undefined,
      getHostCapabilities: () => ({}),
      callServerTool: vi.fn(async (request: { name: string; arguments: Record<string, unknown> }) => {
        calls.push({ name: request.name, args: request.arguments })
        return { content: [], structuredContent: {}, isError: false }
      }),
    } as unknown as App
    const client = createAppBridgeClient()
    client.attach(app)
    client.markConnected()
    await client.prepare({ path: '/a.txt', chunkSize: 1200, ecc: 'Q' })
    expect(calls[0]).toEqual({
      name: 'prepare',
      args: { path: '/a.txt', chunkSize: 1200, ecc: 'Q' },
    })
    await client.end({ transferId: 'qs-x' })
    expect(calls[1]?.args).toEqual({ transferId: 'qs-x' })
    await client.end({ transferId: 'qs-x', played: true })
    expect(calls[2]?.args).toEqual({ transferId: 'qs-x', played: true })
  })

  it('preparedOf narrows the prepare answer', () => {
    const prepared = preparedOf({
      transferId: 'qs-0a1b2c3d4e5f',
      fileName: 'note.txt',
      rawSize: 5,
      deflateSize: 9,
      totalChunks: 1,
      chunkSize: 300,
      sha256: 'a'.repeat(64),
    })
    expect(prepared).toMatchObject({ transferId: 'qs-0a1b2c3d4e5f', totalChunks: 1 })
    expect(preparedOf({})).toBeNull()
  })
})
