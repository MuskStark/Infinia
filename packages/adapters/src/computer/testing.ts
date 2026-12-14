import { vi } from 'vitest'
import type { Action, ActionResult, AppInfo, AppSession, AppSessionInput, CallOptions, Capabilities, ClosedEvent, Element, OpenAppSessionInput, Permission, PermissionRequest, PermissionStatus, Snapshot, StopAppSessionResult } from '@cherrystudio/computer-use'
import type { Logger } from '@infinia/v2-protocol'

import type { ComputerRuntimeClient, ObserveStateInput } from './runtime.js'

/**
 * Test doubles for the computer port tests: recording stubs for the runtime
 * client (typed with the SDK's own types) and small snapshot fixtures. The
 * module travels with the source but nothing in the barrel exports it.
 */

export const QUIET_LOGGER: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => QUIET_LOGGER,
}

export const STUB_ELEMENT: Element = {
  id: '12',
  role: 'button',
  name: 'Submit',
  value: 'Send draft',
  actions: ['pressKey'],
  secondaryActions: [{ id: 'AXPress', label: 'Press' }],
}

const HINT_ELEMENT: Element = {
  id: '13',
  role: 'staticText',
  name: 'Drafting hints',
  actions: [],
  secondaryActions: [],
}

/** Two available capabilities and one the runtime cannot serve. */
export const STUB_CAPABILITIES: Capabilities = {
  platform: 'darwin',
  capabilities: [
    { name: 'accessibility', availability: { status: 'available' } },
    { name: 'screenshot', availability: { status: 'available' } },
    { name: 'click', availability: { status: 'unavailable', reason: { code: 'UNSUPPORTED_CAPABILITY', message: 'global input is off' } } },
  ],
}

/** One undetermined permission and one granted one (the macOS pair). */
export const STUB_PERMISSIONS: PermissionStatus = {
  permissions: [
    { id: 'accessibility', label: 'Accessibility', status: 'notDetermined', interaction: 'systemPrompt' },
    { id: 'screenRecording', label: 'Screen Recording', status: 'granted', interaction: 'none' },
  ],
}

export function permissionOf(id: string, status: Permission['status']): Permission {
  return { id, label: id, status, interaction: 'none' }
}

export type StubTree = 'text' | 'elements' | 'unavailable'

/**
 * A `Snapshot` fixture. `tree: 'text'` carries the runtime-rendered text,
 * `'elements'` drops the text so the adapter must render the lines itself,
 * `'unavailable'` reports an unavailable tree.
 */
export function snapshotFixture(parts: { tree?: StubTree; screenshot?: 'available' | 'unavailable' } = {}): Snapshot {
  const tree = parts.tree ?? 'text'
  const screenshot = parts.screenshot ?? 'unavailable'
  return {
    id: 'snap-1',
    appSessionId: 'session-1',
    app: { id: 'notes', name: 'Notes', identity: 'com.apple.Notes' },
    window: { id: 'win-1', title: 'Notes' },
    inputChannel: { kind: 'accessibility' },
    tree:
      tree === 'unavailable'
        ? { status: 'unavailable', reason: { code: 'CAPTURE_FAILED', message: 'the tree is unavailable' } }
        : tree === 'text'
          ? {
              status: 'available',
              elements: [STUB_ELEMENT, HINT_ELEMENT],
              text: '12 button Submit [Send draft] {pressKey}\n13 staticText Drafting hints',
              truncated: [],
            }
          : { status: 'available', elements: [STUB_ELEMENT, HINT_ELEMENT], truncated: ['nodes'] },
    screenshot:
      screenshot === 'available'
        ? { status: 'available', image: { mimeType: 'image/png', width: 320, height: 160, data: new Uint8Array([137, 80, 78, 71]) } }
        : { status: 'unavailable', reason: { code: 'CAPTURE_NOT_REQUESTED', message: 'no screenshot was requested' } },
  }
}

/** Recording stubs for every `ComputerRuntimeClient` method. */
export function createStubClient() {
  const listeners: ((event: ClosedEvent) => void)[] = []
  const getCapabilities = vi.fn(async (_options?: CallOptions): Promise<Capabilities> => ({ ...STUB_CAPABILITIES }))
  const getPermissionStatus = vi.fn(async (_options?: CallOptions): Promise<PermissionStatus> => ({ ...STUB_PERMISSIONS }))
  const requestPermissions = vi.fn(async (_input: PermissionRequest, _options?: CallOptions): Promise<PermissionStatus> => ({ ...STUB_PERMISSIONS }))
  const listApps = vi.fn(async (_options?: CallOptions): Promise<AppInfo[]> => [{ id: 'notes', name: 'Notes', identity: 'com.apple.Notes' }])
  const openAppSession = vi.fn(async (_input: OpenAppSessionInput, _options?: CallOptions): Promise<AppSession> => ({
    id: 'session-1',
    app: { id: 'notes', name: 'Notes', identity: 'com.apple.Notes' },
    status: 'active',
  }))
  const getAppState = vi.fn(async (_input: ObserveStateInput, _options?: CallOptions): Promise<Snapshot> => snapshotFixture())
  const act = vi.fn(async (_input: Action, _options?: CallOptions): Promise<ActionResult> => ({
    status: 'completed',
    observation: { status: 'unavailable', reason: { code: 'CAPTURE_NOT_REQUESTED', message: 'no post-action observation' } },
  }))
  const stopAppSession = vi.fn(async (_input: AppSessionInput, _options?: CallOptions): Promise<StopAppSessionResult> => ({
    appSessionId: 'session-1',
    status: 'stopped',
    cleanup: 'complete',
  }))
  const onClosed = vi.fn((listener: (event: ClosedEvent) => void) => {
    listeners.push(listener)
    return () => {
      const at = listeners.indexOf(listener)
      if (at >= 0) listeners.splice(at, 1)
    }
  })
  const close = vi.fn(async () => {})
  const client: ComputerRuntimeClient = {
    getCapabilities,
    getPermissionStatus,
    requestPermissions,
    listApps,
    openAppSession,
    getAppState,
    act,
    stopAppSession,
    onClosed,
    close,
  }
  return {
    client,
    getCapabilities,
    getPermissionStatus,
    requestPermissions,
    listApps,
    openAppSession,
    getAppState,
    act,
    stopAppSession,
    onClosed,
    close,
    /** Delivers the runtime's closed event to every subscribed listener. */
    emitClosed: (event: ClosedEvent) => {
      for (const listener of [...listeners]) listener(event)
    },
  }
}
