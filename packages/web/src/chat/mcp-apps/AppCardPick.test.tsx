// Card R9.9 acceptance (specs/mcp R30a / E35, at the card): the pick
// extension is declared to a BUILT-IN server's App on a desktop whose bridge
// carries `pickFilePath` — and to nobody else; the App's picks reach the
// platform's own dialogs. A card never waits for the servers list, so the
// declaration is optimistic while the list is not in and every request is
// checked against it.
import { render, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Api, Platform } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { DESKTOP_BRIDGE_METHODS } from '../../platform/desktopBridge.js'
import { AppCard } from './AppCard.js'
import {
  actFlush,
  cleanupAppCardTests,
  fakeApi,
  iframeOf,
  installFakeIntersectionObserver,
  newTestQueryClient,
  postFromFrame,
  tick,
} from './AppCardTestSupport.js'
import { McpAppsProvider } from './context.js'
import { builtinStateOf, SERVERS_QUERY_KEY } from './serverName.js'

const VERSION = SUPPORTED_PROTOCOL_VERSIONS.at(-1) ?? '2025-11-21'
type ServerList = Awaited<ReturnType<Api['mcp']['listMcpServers']>>
type ServerRecord = ServerList['items'][number]

const BUILTIN: ServerRecord = {
  id: 'excel',
  name: 'Excel Splitter',
  transport: 'builtin',
  enabled: true,
  status: 'connected',
}
const USER: ServerRecord = { id: 'm1', name: 'files', transport: 'stdio', enabled: true, status: 'connected' }
const NO_PAGE = null

interface Frame {
  id?: number
  result?: { hostCapabilities?: { experimental?: Record<string, unknown> } }
  error?: { code?: number }
}

type PickFilePath = (opts?: { accept?: string[] }) => Promise<string | null>

interface PickPlatform extends Platform {
  pickFilePath: Mock<PickFilePath>
  pickDirectory: Mock<() => Promise<string | null>>
}

interface OpenedCard {
  platform: PickPlatform
  api: Api
  /** Waits until the cached servers list has made the server's kind known. */
  whenListed(): Promise<void>
  frames(): Frame[]
  send(id: number, method: string, params: unknown): Promise<Frame | undefined>
}

/** A servers list that answers only once `resolve` is called. */
function deferredServerList(): {
  promise: Promise<ServerList>
  resolve(list: ServerList): void
} {
  let resolve!: (list: ServerList) => void
  const promise = new Promise<ServerList>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** A preload-shaped bridge on `window.infiniaDesktop`; the named extras only when asked for. */
function installDesktopBridge(withPickFilePath: boolean, withCaptureFrame = false, withRegionExtras = false): void {
  const bridge: Record<string, unknown> = {}
  for (const method of DESKTOP_BRIDGE_METHODS) {
    if (method === 'pickFilePath' && !withPickFilePath) continue
    if (method === 'captureFrame' && !withCaptureFrame) continue
    if ((method === 'selectRegion' || method === 'hideForCapture') && !withRegionExtras) continue
    bridge[method] = vi.fn()
  }
  bridge['capabilities'] = vi.fn(() => ({ desktop: true, systemNotifications: true, updates: false }))
  ;(window as unknown as { infiniaDesktop?: unknown }).infiniaDesktop = bridge
}

function platformOf(): PickPlatform {
  const platform: PickPlatform = {
    pickFilePath: vi.fn<PickFilePath>(async () => '/Users/u/Desktop/orders.xlsx'),
    pickDirectory: vi.fn(async () => '/Users/u/Documents/out'),
    openExternal: vi.fn(async () => {}),
  } as unknown as PickPlatform
  return platform
}

/**
 * Opens a card and completes its `ui/initialize`; answers are read off the
 * iframe's window. `warm` puts the server into the servers cache first;
 * `hold` keeps the list from arriving until released.
 */
async function openedCard(server: ServerRecord, opening: { warm?: boolean; hold?: DeferredList } = {}): Promise<OpenedCard> {
  const api = fakeApi()
  const { hold } = opening
  api.mcp.listMcpServers =
    hold === undefined
      ? vi.fn(async (): Promise<ServerList> => ({ items: [server], nextCursor: NO_PAGE }))
      : (vi.fn(() => hold.promise) as unknown as typeof api.mcp.listMcpServers)
  const platform = platformOf()
  const queryClient = newTestQueryClient()
  if (opening.warm === true) queryClient.setQueryData(SERVERS_QUERY_KEY, { items: [server], nextCursor: NO_PAGE })

  function Harness({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <McpAppsProvider
          value={{
            sessionId: 's_1',
            api,
            platform,
            draftKey: 's_1',
            setDraft: vi.fn(),
            openExternal: platform.openExternal,
          }}
        >
          {children}
        </McpAppsProvider>
      </QueryClientProvider>
    )
  }
  const { container } = render(
    <Harness>
      <AppCard serverId={server.id} resourceUri="ui://x/wizard" autoOpen />
    </Harness>,
  )
  await tick()
  const iframe = await waitFor(() => iframeOf(container))
  const win = iframe.contentWindow
  const postSpy = vi.spyOn(win as Window, 'postMessage')
  const frames = (): Frame[] => postSpy.mock.calls.map((call) => call[0] as Frame)
  const send = async (id: number, method: string, params: unknown): Promise<Frame | undefined> => {
    await postFromFrame(win, { jsonrpc: '2.0', id, method, params })
    await waitFor(() => expect(frames().some((frame) => frame.id === id)).toBe(true))
    return frames().find((frame) => frame.id === id)
  }
  await send(1, 'ui/initialize', {
    protocolVersion: VERSION,
    appInfo: { name: 'app', version: '1.0.0' },
    appCapabilities: {},
  })
  // The real App completes the handshake with this notification before anything else.
  await postFromFrame(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
  return {
    platform,
    api,
    whenListed: async () => {
      await waitFor(() =>
        expect(builtinStateOf(queryClient, server.id)).toBe(server.transport === 'builtin' ? 'builtin' : 'user'),
      )
    },
    frames,
    send,
  }
}

type DeferredList = ReturnType<typeof deferredServerList>

/** The declared `experimental` capabilities of the card's handshake answer. */
const declaredOf = (card: OpenedCard): Record<string, unknown> | undefined =>
  card.frames().find((frame) => frame.id === 1)?.result?.hostCapabilities?.experimental

beforeAll(async () => {
  await initI18n()
})

beforeEach(installFakeIntersectionObserver)

afterEach(() => {
  cleanupAppCardTests()
  delete (window as unknown as { infiniaDesktop?: unknown }).infiniaDesktop
})

describe('the pick extension at the App card (R30a / E35; card R9.9)', () => {
  it("E35: a built-in server's App on the desktop is offered the pick, and its picks reach the platform", async () => {
    installDesktopBridge(true)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toEqual({ 'infinia/pick-path': {} })

    const file = await card.send(7, 'infinia/pick-path', { kind: 'file', accept: ['.xlsx'] })
    expect(file).toMatchObject({ id: 7, result: { path: '/Users/u/Desktop/orders.xlsx' } })
    expect(card.platform.pickFilePath).toHaveBeenCalledTimes(1)
    expect(card.platform.pickFilePath).toHaveBeenCalledWith({ accept: ['.xlsx'] })

    const folder = await card.send(8, 'infinia/pick-path', { kind: 'directory' })
    expect(folder).toMatchObject({ id: 8, result: { path: '/Users/u/Documents/out' } })
    expect(card.platform.pickDirectory).toHaveBeenCalledTimes(1)
  })

  it('E35: once the servers list is in, the App of a user server is not even told', async () => {
    installDesktopBridge(true)
    const card = await openedCard(USER, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toBeUndefined()
    const refused = await card.send(9, 'infinia/pick-path', { kind: 'file' })
    expect(refused).toMatchObject({ id: 9, error: { code: -32601 } })
    expect(card.platform.pickFilePath).not.toHaveBeenCalled()
    expect(card.platform.pickDirectory).not.toHaveBeenCalled()
  })

  it("E35: a cold cache gets a user server's App a declaration, but never a dialog", async () => {
    installDesktopBridge(true)
    // The list is still on its way when the card opens: the declaration is
    // optimistic, the request is where the server is checked.
    const gate = deferredServerList()
    const card = await openedCard(USER, { hold: gate })
    await actFlush()
    expect(declaredOf(card)).toEqual({ 'infinia/pick-path': {} })
    const unknown = await card.send(9, 'infinia/pick-path', { kind: 'file' })
    expect(unknown).toMatchObject({ id: 9, error: { code: -32601 } })
    gate.resolve({ items: [USER], nextCursor: NO_PAGE })
    await card.whenListed()
    const known = await card.send(10, 'infinia/pick-path', { kind: 'file' })
    expect(known).toMatchObject({ id: 10, error: { code: -32601 } })
    expect(card.platform.pickFilePath).not.toHaveBeenCalled()
  })

  it('a cold cache gets a built-in App its pick as soon as the list names it', async () => {
    installDesktopBridge(true)
    const gate = deferredServerList()
    const card = await openedCard(BUILTIN, { hold: gate })
    await actFlush()
    const early = await card.send(9, 'infinia/pick-path', { kind: 'file' })
    expect(early).toMatchObject({ id: 9, error: { code: -32601 } })
    gate.resolve({ items: [BUILTIN], nextCursor: NO_PAGE })
    await card.whenListed()
    const served = await card.send(10, 'infinia/pick-path', { kind: 'file', accept: ['.xlsx'] })
    expect(served).toMatchObject({ id: 10, result: { path: '/Users/u/Desktop/orders.xlsx' } })
    expect(card.platform.pickFilePath).toHaveBeenCalledTimes(1)
  })

  it('E35: without a desktop bridge — the browser — even a built-in App is offered nothing', async () => {
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toBeUndefined()
  })

  it('S-20 R27: a stale desktop bridge without pickFilePath degrades — no declaration, the card still opens', async () => {
    installDesktopBridge(false)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toBeUndefined()
    expect(card.api.mcp.readResource).toHaveBeenCalledTimes(1)
  })

  it('a card never waits for the servers list: its handshake completes while the list is held back', async () => {
    installDesktopBridge(true)
    const gate = deferredServerList()
    const card = await openedCard(BUILTIN, { hold: gate })
    await actFlush()
    expect(card.frames().some((frame) => frame.id === 1)).toBe(true)
    gate.resolve({ items: [BUILTIN], nextCursor: NO_PAGE })
    await card.whenListed()
  })
})

describe('the capture extension at the App card (S-07 R30b, specs/qrsync R11)', () => {
  const FRAME = { jpeg: 'data:image/jpeg;base64,/9j/4AAQ', width: 1280, height: 720 }

  it("E15: a built-in server's App on a desktop with the capture is told so, and its requests reach the bridge", async () => {
    installDesktopBridge(true, true)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toEqual({ 'infinia/pick-path': {}, 'infinia/capture-frame': {} })
    const capture = (window as unknown as { infiniaDesktop: Record<string, ReturnType<typeof vi.fn>> }).infiniaDesktop
    capture['captureFrame'] = vi.fn(async () => FRAME)
    const frame = await card.send(20, 'infinia/capture-frame', {})
    expect(frame).toMatchObject({ id: 20, result: FRAME })
    expect(capture['captureFrame']).toHaveBeenCalledTimes(1)
  })

  it('R11 rev: the App-sent region rides through the wiring to the desktop bridge', async () => {
    installDesktopBridge(true, true)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    const capture = (window as unknown as { infiniaDesktop: Record<string, ReturnType<typeof vi.fn>> }).infiniaDesktop
    capture['captureFrame'] = vi.fn(async () => FRAME)
    const region = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    const frame = await card.send(24, 'infinia/capture-frame', { region })
    expect(frame).toMatchObject({ id: 24, result: FRAME })
    // The desktop contract wraps the region in its request envelope.
    expect(capture['captureFrame']).toHaveBeenCalledWith({ region })
  })

  it('E16: a user server\'s App is not told and the capture never runs', async () => {
    installDesktopBridge(true, true)
    const card = await openedCard(USER, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toBeUndefined()
    const refused = await card.send(21, 'infinia/capture-frame', {})
    expect(refused).toMatchObject({ id: 21, error: { code: -32601 } })
    const capture = (window as unknown as { infiniaDesktop: Record<string, ReturnType<typeof vi.fn>> }).infiniaDesktop
    expect(capture['captureFrame']).not.toHaveBeenCalled()
  })

  it('a stale desktop bridge without captureFrame declares nothing to capture (specs/qrsync R11)', async () => {
    installDesktopBridge(true, false)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toEqual({ 'infinia/pick-path': {} })
    const refused = await card.send(22, 'infinia/capture-frame', {})
    expect(refused).toMatchObject({ id: 22, error: { code: -32601 } })
  })
})

describe('the region/hide extensions at the App card (specs/qrsync R11 rev 2026-12-22)', () => {
  it("E16f: a built-in App on a desktop with the overlay is told so, and its drag reaches the bridge", async () => {
    installDesktopBridge(true, true, true)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toEqual({
      'infinia/pick-path': {},
      'infinia/capture-frame': {},
      'infinia/select-region': {},
      'infinia/hide-for-capture': {},
    })
    const desktop = (window as unknown as { infiniaDesktop: Record<string, ReturnType<typeof vi.fn>> }).infiniaDesktop
    const region = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    // The desktop answers the bare dragged region (null = cancel).
    desktop['selectRegion'] = vi.fn(async () => region)
    const picked = await card.send(25, 'infinia/select-region', {})
    expect(picked).toMatchObject({ id: 25, result: { region } })
    expect(desktop['selectRegion']).toHaveBeenCalledTimes(1)
  })

  it('E16g: hide-for-capture forwards the flag to the desktop bridge', async () => {
    installDesktopBridge(true, true, true)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    const desktop = (window as unknown as { infiniaDesktop: Record<string, ReturnType<typeof vi.fn>> }).infiniaDesktop
    // The desktop answers nothing (void) — the App still gets `{}`.
    desktop['hideForCapture'] = vi.fn(async () => undefined)
    expect(await card.send(26, 'infinia/hide-for-capture', { hidden: true })).toMatchObject({ id: 26, result: {} })
    expect(await card.send(27, 'infinia/hide-for-capture', { hidden: false })).toMatchObject({ id: 27, result: {} })
    expect(desktop['hideForCapture']).toHaveBeenNthCalledWith(1, true)
    expect(desktop['hideForCapture']).toHaveBeenNthCalledWith(2, false)
  })

  it('a stale desktop bridge without the extras declares neither new extension', async () => {
    installDesktopBridge(true, true, false)
    const card = await openedCard(BUILTIN, { warm: true })
    await actFlush()
    expect(declaredOf(card)).toEqual({ 'infinia/pick-path': {}, 'infinia/capture-frame': {} })
    const refusedRegion = await card.send(28, 'infinia/select-region', {})
    expect(refusedRegion).toMatchObject({ id: 28, error: { code: -32601 } })
    const refusedHide = await card.send(29, 'infinia/hide-for-capture', { hidden: true })
    expect(refusedHide).toMatchObject({ id: 29, error: { code: -32601 } })
  })
})
