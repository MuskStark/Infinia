import { describe, expect, it, vi } from 'vitest'
import type { App } from '@modelcontextprotocol/ext-apps'
import { createAppBridgeClient, PICK_PATH_METHOD } from './real.js'

/** A minimal fake of the official `App`: only what attach, markConnected and pickPath touch. */
function fakeApp(options: { experimental?: unknown; request?: (...args: unknown[]) => Promise<unknown> } = {}): App {
  return {
    addEventListener: vi.fn(),
    getHostContext: () => undefined,
    getHostCapabilities: () => ({ experimental: options.experimental }),
    request: options.request ?? (() => Promise.resolve({ path: '/Users/u/Desktop/orders.xlsx' })),
  } as unknown as App
}

function connectedClient(options: { experimental?: unknown; request?: (...args: unknown[]) => Promise<unknown> } = {}, onChange?: () => void) {
  const client = createAppBridgeClient(onChange)
  client.attach(fakeApp(options))
  client.markConnected()
  return client
}

describe('canPickPath (specs/excel R36, card R9.9)', () => {
  it('starts false before the handshake', () => {
    expect(createAppBridgeClient().canPickPath).toBe(false)
  })

  it('markConnected sets it true exactly when the declared experimental entry is an object, and calls onChange', () => {
    let changed = 0
    const client = connectedClient({ experimental: { [PICK_PATH_METHOD]: {} } }, () => {
      changed += 1
    })
    expect(client.canPickPath).toBe(true)
    expect(changed).toBeGreaterThan(0)

    expect(connectedClient({ experimental: {} }).canPickPath).toBe(false)
    expect(connectedClient({ experimental: { [PICK_PATH_METHOD]: true } }).canPickPath).toBe(false)
    expect(connectedClient({ experimental: { [PICK_PATH_METHOD]: 'infinia' } }).canPickPath).toBe(false)
    expect(connectedClient({ experimental: { [PICK_PATH_METHOD]: [] } }).canPickPath).toBe(false)
    expect(connectedClient({}).canPickPath).toBe(false)
  })
})

describe('pickPath', () => {
  it("sends 'file' with the workbook accept list and a long timeout, and returns the chosen path", async () => {
    const request = vi.fn(() => Promise.resolve({ path: '/Users/u/Desktop/orders.xlsx' }))
    const client = connectedClient({ experimental: { [PICK_PATH_METHOD]: {} }, request })
    await expect(client.pickPath('file')).resolves.toBe('/Users/u/Desktop/orders.xlsx')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      { method: PICK_PATH_METHOD, params: { kind: 'file', accept: ['.xlsx'] } },
      expect.anything(),
      expect.objectContaining({ timeout: expect.any(Number) }),
    )
  })

  it("sends 'directory' without an accept list", async () => {
    const request = vi.fn((_request: unknown, _schema: unknown) => Promise.resolve({ path: '/Users/u/Documents/out' }))
    const client = connectedClient({ experimental: { [PICK_PATH_METHOD]: {} }, request })
    await expect(client.pickPath('directory')).resolves.toBe('/Users/u/Documents/out')
    expect(request.mock.calls[0]?.[0]).toEqual({ method: PICK_PATH_METHOD, params: { kind: 'directory' } })
  })

  it('a null path passes through: the dialog was cancelled', async () => {
    const client = connectedClient({ request: () => Promise.resolve({ path: null }) })
    await expect(client.pickPath('file')).resolves.toBeNull()
  })

  it('a rejected request resolves to null and leaves ready alone', async () => {
    const client = connectedClient({ request: () => Promise.reject(new Error('method not found')) })
    await expect(client.pickPath('file')).resolves.toBeNull()
    expect(client.ready).toBe(true)
  })

  it('a malformed result resolves to null', async () => {
    for (const answer of [{}, { path: 7 }, null]) {
      const client = connectedClient({ request: () => Promise.resolve(answer) })
      await expect(client.pickPath('directory')).resolves.toBeNull()
    }
  })
})
