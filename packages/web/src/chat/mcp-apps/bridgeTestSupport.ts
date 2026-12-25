/*
 * Shared harness for the bridge tests (card R6.7 §2): the fake deps, a
 * recording target window, and the helpers that drive the SDK's dispatch the
 * way the iframe would.
 */
import { vi } from 'vitest'

import {
  createAppBridge,
  type AppBridgeDeps,
  type CaptureFrameRegion,
  type CaptureFrameResult,
  type SelectRegionAnswer,
} from './bridge.js'

export type Hosted = ReturnType<typeof createAppBridge>
export type Bridge = Hosted['bridge']
export type CallToolParams = Parameters<NonNullable<Bridge['oncalltool']>>[0]
export type HandlerExtra = Parameters<NonNullable<Bridge['oncalltool']>>[1]
export type ListToolsResult = Awaited<ReturnType<AppBridgeDeps['listTools']>>
export type CallToolOutcome = Awaited<ReturnType<AppBridgeDeps['callTool']>>

export const TOOL_LIST: ListToolsResult = [
  { name: 'estimate', description: 'estimate' },
  { name: 'split', description: 'split' },
  { name: 'secret', description: 'hidden', ui: { visibility: ['model'] } },
]

export function makeDeps(overrides: Partial<AppBridgeDeps> = {}): AppBridgeDeps {
  return {
    serverId: 'm1',
    sessionId: 's_1',
    readResource: vi.fn(async () => ({ uri: 'ui://x/wizard', mimeType: 'text/html;profile=mcp-app', text: '<html></html>', meta: {} })),
    listTools: vi.fn<() => Promise<ListToolsResult>>(async () => TOOL_LIST),
    callTool: vi.fn<() => Promise<CallToolOutcome>>(async () => ({
      kind: 'result',
      result: { content: [{ type: 'text', text: 'ok' }], isError: false },
    })),
    resolveAppApproval: vi.fn(async () => ({ approvalId: 'app_1', decision: 'allow-once' })),
    openExternal: vi.fn(async () => {}),
    setDraft: vi.fn(),
    pathPick: false,
    pathPickAllowed: () => false,
    pickPath: vi.fn<() => Promise<string | null>>(async () => null),
    captureFrame: false,
    captureFrameAllowed: () => false,
    captureFrameOnce: vi.fn<(region?: CaptureFrameRegion) => Promise<CaptureFrameResult | null>>(async () => null),
    selectRegion: false,
    selectRegionAllowed: () => false,
    selectRegionOnce: vi.fn<() => Promise<SelectRegionAnswer | null>>(async () => null),
    hideForCapture: false,
    hideForCaptureAllowed: () => false,
    hideForCaptureOnce: vi.fn<(hidden: boolean) => Promise<unknown>>(async () => null),
    hostContext: { displayMode: 'inline', availableDisplayModes: ['inline'], locale: 'zh', theme: 'light' },
    confirm: vi.fn(async () => true),
    log: vi.fn(),
    onHeight: vi.fn(),
    onReady: vi.fn(),
    onTimeout: vi.fn(),
    ...overrides,
  }
}

/** The SDK hands its own context object; the handlers never touch it here. */
export const extra = {} as HandlerExtra

export function callErrorOf(promise: Promise<unknown>): Promise<{ code: number | undefined; message: string }> {
  return promise.then(
    () => {
      throw new Error('expected the handler to throw')
    },
    (error: unknown) => {
      const code = (error as { code?: number }).code
      return { code, message: error instanceof Error ? error.message : String(error) }
    },
  )
}

/** Fake target window: records what the transport posts. */
export function fakeWindow(): { target: Window; posts: unknown[] } {
  const posts: unknown[] = []
  const target = { postMessage: (message: unknown) => posts.push(message) } as unknown as Window
  return { target, posts }
}

export function asOnmessage(transport: { onmessage?: unknown }): (message: unknown) => Promise<void> {
  const handler = transport.onmessage as ((message: never) => Promise<void>) | undefined
  if (handler === undefined) throw new Error('transport has no onmessage')
  return (message: unknown) => handler(message as never)
}

/** Connects a transport, drives the `initialized` notification, returns the transport. */
export async function initialize(
  hosted: Hosted,
  target: Window,
): Promise<{ transport: ReturnType<Hosted['transportFor']> }> {
  const transport = hosted.transportFor(target)
  await hosted.bridge.connect(transport)
  await asOnmessage(transport)({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
  // The SDK dispatches notification handlers on a microtask.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return { transport }
}
