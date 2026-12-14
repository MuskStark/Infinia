// Card R9.9 acceptance (specs/mcp R30a / E35): the host side of the native
// path pick — an `infinia/pick-path` request opens the platform's dialog for
// a built-in server's App on a host that has one, and is neither declared nor
// answered for anybody else.
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/ext-apps/app-bridge'
import { describe, expect, it, vi } from 'vitest'

import { createAppBridge, PICK_PATH_METHOD } from './bridge.js'
import { asOnmessage, fakeWindow, initialize, makeDeps } from './bridgeTestSupport.js'
import type { Hosted } from './bridgeTestSupport.js'

interface Frame {
  id?: number
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

const VERSION = SUPPORTED_PROTOCOL_VERSIONS.at(-1) ?? '2025-11-21'

/** A connected bridge whose `ui/initialize` answer is already in `posts`. */
async function connected(overrides: Partial<Parameters<typeof makeDeps>[0]> = {}): Promise<{
  deps: ReturnType<typeof makeDeps>
  hosted: Hosted
  posts: unknown[]
  post(id: number, params: unknown): Promise<Frame>
}> {
  // A declared pick is served unless the test says otherwise.
  const deps = makeDeps({ pathPickAllowed: () => overrides.pathPick === true, ...overrides })
  const hosted = createAppBridge(deps)
  const { target, posts } = fakeWindow()
  const { transport } = await initialize(hosted, target)
  const frames = (): Frame[] => posts as Frame[]
  const post = async (id: number, params: unknown): Promise<Frame> => {
    await asOnmessage(transport)({ jsonrpc: '2.0', id, method: PICK_PATH_METHOD, params })
    await vi.waitFor(() => expect(frames().some((frame) => frame.id === id)).toBe(true), { timeout: 5000 })
    return frames().find((frame) => frame.id === id) ?? {}
  }
  await asOnmessage(transport)({
    jsonrpc: '2.0',
    id: 1,
    method: 'ui/initialize',
    params: { protocolVersion: VERSION, appInfo: { name: 'app', version: '1.0.0' }, appCapabilities: {} },
  })
  await vi.waitFor(() => expect(frames().some((frame) => frame.id === 1)).toBe(true), { timeout: 5000 })
  return { deps, hosted, posts, post }
}

const hostCapabilitiesOf = (posts: unknown[]): Record<string, unknown> | undefined => {
  const result = (posts as Frame[]).find((frame) => frame.id === 1)?.result
  return result?.['hostCapabilities'] as Record<string, unknown> | undefined
}

describe('infinia/pick-path (R30a, E35; card R9.9)', () => {
  it('E35: a built-in App on a host with pickers is told so at the handshake', async () => {
    const { deps, posts } = await connected({ pathPick: true, pickPath: vi.fn(async () => null) })
    const capabilities = hostCapabilitiesOf(posts)
    expect(capabilities?.['experimental']).toEqual({ [PICK_PATH_METHOD]: {} })
    // Everything else in the R27 answer is unchanged.
    const answer = (posts as Frame[]).find((frame) => frame.id === 1)?.result ?? {}
    expect(answer['protocolVersion']).toBe(VERSION)
    expect(answer['hostInfo']).toEqual({ name: 'infinia', version: '0.1.0' })
    expect(answer['hostContext']).toEqual(deps.hostContext)
    expect(capabilities).not.toHaveProperty('openLinks')
  })

  it('E35: file picks open the file dialog with the filters, directory picks the folder dialog; a cancel is null', async () => {
    const pickPath = vi.fn(async (kind: 'file' | 'directory') => (kind === 'file' ? '/Users/u/Desktop/orders.xlsx' : null))
    const { deps, post } = await connected({ pathPick: true, pickPath })
    expect(await post(10, { kind: 'file', accept: ['.xlsx'] })).toMatchObject({
      result: { path: '/Users/u/Desktop/orders.xlsx' },
    })
    expect(await post(11, { kind: 'directory' })).toMatchObject({ result: { path: null } })
    expect(deps.pickPath).toHaveBeenCalledTimes(2)
    expect(deps.pickPath).toHaveBeenNthCalledWith(1, 'file', ['.xlsx'])
    expect(deps.pickPath).toHaveBeenNthCalledWith(2, 'directory', undefined)
    // The system dialog is the user's consent: no confirm bar.
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  it('E35: a wrong shape answers -32602 "invalid pick request" and opens nothing', async () => {
    const { deps, post } = await connected({ pathPick: true })
    const bad = [
      { kind: 'symlink' },
      {},
      { kind: 'file', accept: 'xlsx' },
      { kind: 'file', accept: [''] },
      { kind: 'directory', accept: ['.xlsx'] },
      { kind: 'file', accept: ['.a', '.b', '.c', '.d', '.e', '.f', '.g', '.h', '.i'] },
      { kind: 'file', path: '/etc/passwd' },
    ]
    for (const [index, params] of bad.entries()) {
      expect(await post(20 + index, params)).toMatchObject({
        id: 20 + index,
        error: { code: -32602, message: 'invalid pick request' },
      })
    }
    expect(deps.pickPath).not.toHaveBeenCalled()
  })

  it('E35: a declaration the list no longer backs is refused on the request — the check is per request', async () => {
    let served = true
    const { deps, post, posts } = await connected({ pathPick: true, pathPickAllowed: () => served })
    expect(hostCapabilitiesOf(posts)?.['experimental']).toEqual({ [PICK_PATH_METHOD]: {} })
    expect(await post(31, { kind: 'file' })).toMatchObject({ id: 31, result: { path: null } })
    served = false
    expect(await post(32, { kind: 'file' })).toMatchObject({ id: 32, error: { code: -32601 } })
    expect(deps.pickPath).toHaveBeenCalledTimes(1)
  })

  it('E35: before the handshake the request is refused and no dialog opens', async () => {
    const deps = makeDeps({ pathPick: true, pathPickAllowed: () => true })
    const hosted = createAppBridge(deps)
    const { target, posts } = fakeWindow()
    // Connected, but `ui/notifications/initialized` never arrived.
    const transport = hosted.transportFor(target)
    await hosted.bridge.connect(transport)
    await asOnmessage(transport)({ jsonrpc: '2.0', id: 3, method: PICK_PATH_METHOD, params: { kind: 'file' } })
    await vi.waitFor(() => {
      expect((posts as Frame[]).find((frame) => frame.id === 3)).toMatchObject({
        id: 3,
        error: { code: -32000, message: 'path pick before initialized' },
      })
    })
    expect(deps.pickPath).not.toHaveBeenCalled()
    await hosted.dispose()
  })

  it('E35: the App of a user server gets neither the declaration nor the method', async () => {
    const { deps, posts, post } = await connected()
    expect(hostCapabilitiesOf(posts)?.['experimental']).toBeUndefined()
    expect(await post(30, { kind: 'file', accept: ['.xlsx'] })).toMatchObject({
      id: 30,
      error: { code: -32601 },
    })
    expect(deps.pickPath).not.toHaveBeenCalled()
  })

  it('a pick the platform cannot perform answers -32000 "path pick failed"', async () => {
    const { post } = await connected({
      pathPick: true,
      pickPath: vi.fn(async () => {
        throw new Error('INVALID_PARAMS: the main process rejected the request')
      }),
    })
    expect(await post(40, { kind: 'file' })).toMatchObject({ id: 40, error: { code: -32000, message: 'path pick failed' } })
  })
})
