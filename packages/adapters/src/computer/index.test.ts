/// <reference types="node" />

import { describe, expect, it, vi } from 'vitest'
import { ComputerUseError } from '@cherrystudio/computer-use'
import type { Action } from '@cherrystudio/computer-use'
import type { ComputerAction, ComputerImage } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import { createComputerPort } from './index.js'
import type { ComputerPortDeps } from './index.js'
import { STUB_PERMISSIONS, createStubClient, permissionOf, snapshotFixture } from './testing.js'

/**
 * Computer port adapter tests (specs/computer/SPEC.md, card C2): wire-type
 * mapping, `allowGlobalInput: false` on every action (R9), `activation:
 * 'never'`, the upstream error mapping (R15) and the requestAccess flow.
 * Every test injects a stub client and a fake encoder — the real runtime
 * never starts here.
 */

/** The port contract requires a signal; these tests never abort it. */
const NEVER = new AbortController().signal

const FAKE_IMAGE: ComputerImage = { mediaType: 'image/jpeg', width: 10, height: 5, contentBase64: 'aW1n' }

function makePort(overrides: ComputerPortDeps = {}) {
  const stub = createStubClient()
  const encode = vi.fn(async (): Promise<ComputerImage | undefined> => FAKE_IMAGE)
  const startClient = vi.fn(async () => stub.client)
  const port = createComputerPort({
    startClient,
    platform: 'darwin',
    osRelease: '24.3.0',
    encode,
    ...overrides,
  })
  return { port, encode, startClient, ...stub }
}

describe('status', () => {
  it('lists only available capabilities and maps the upstream permissions', async () => {
    const { port } = makePort()
    const status = await port.status()
    expect(status).toEqual({
      platform: 'mac',
      permissions: [
        { id: 'accessibility', label: 'Accessibility', status: 'unknown' },
        { id: 'screenRecording', label: 'Screen Recording', status: 'granted' },
      ],
      capabilities: ['accessibility', 'screenshot'],
    })
  })

  it('resolves even when the client throws', async () => {
    const { port, getCapabilities } = makePort()
    getCapabilities.mockImplementation(async () => {
      throw new Error('helper crashed')
    })
    const status = await port.status()
    expect(status).toEqual({ platform: 'mac', permissions: [], capabilities: [] })
  })

  it('on an unsupported platform it answers without starting the runtime', async () => {
    const { port, startClient } = makePort({ platform: 'darwin', osRelease: '22.6.0' })
    const status = await port.status()
    expect(status).toEqual({
      platform: 'unsupported',
      reason: 'computer use needs macOS 14 or later (found 22.6.0)',
      permissions: [],
      capabilities: [],
    })
    expect(startClient).not.toHaveBeenCalled()
  })
})

describe('open, listApps and stop', () => {
  it('open maps the app session, reading the bundle id from the upstream identity', async () => {
    const { port, openAppSession } = makePort()
    const session = await port.open('notes', NEVER)
    expect(openAppSession).toHaveBeenCalledWith({ appId: 'notes' }, { signal: NEVER })
    expect(session).toEqual({
      sessionId: 'session-1',
      app: { id: 'notes', name: 'Notes', bundleId: 'com.apple.Notes' },
    })
  })

  it('listApps maps every identity to a bundle id', async () => {
    const { port, listApps } = makePort()
    const apps = await port.listApps(NEVER)
    expect(listApps).toHaveBeenCalledWith({ signal: NEVER })
    expect(apps).toEqual([{ id: 'notes', name: 'Notes', bundleId: 'com.apple.Notes' }])
  })

  it('stop ends the app session and drops nothing else', async () => {
    const { port, stopAppSession } = makePort()
    await port.stop('session-1', NEVER)
    expect(stopAppSession).toHaveBeenCalledWith({ appSessionId: 'session-1' }, { signal: NEVER })
  })

  it('an upstream error in open, listApps or stop rejects with the code on an adapter error (R15)', async () => {
    const { port, listApps, stopAppSession } = makePort()
    listApps.mockImplementation(async () => {
      throw new ComputerUseError('PERMISSION_REQUIRED', 'accessibility is not granted', {})
    })
    stopAppSession.mockImplementation(async () => {
      throw new ComputerUseError('APP_SESSION_NOT_FOUND', 'no such session', {})
    })
    const listError = await port.listApps(NEVER).catch((error: unknown) => error)
    expect(listError).toBeInstanceOf(AdapterError)
    expect((listError as AdapterError).code).toBe('PERMISSION_REQUIRED')
    expect((listError as AdapterError).message).toContain('accessibility is not granted')
    const stopError = await port.stop('session-9', NEVER).catch((error: unknown) => error)
    expect(stopError).toBeInstanceOf(AdapterError)
    expect((stopError as AdapterError).code).toBe('APP_SESSION_NOT_FOUND')
  })
})

describe('observe', () => {
  it('passes the tree/screenshot flags and never activates (R9)', async () => {
    const { port, getAppState } = makePort()
    await port.open('notes', NEVER)
    await port.observe('session-1', { tree: true, screenshot: true }, NEVER)
    expect(getAppState).toHaveBeenCalledWith(
      { appSessionId: 'session-1', includeAX: true, includeScreenshot: true, activation: 'never' },
      { signal: NEVER },
    )
    await port.observe('session-1', { tree: false, screenshot: true }, NEVER)
    expect(getAppState).toHaveBeenLastCalledWith(
      { appSessionId: 'session-1', includeAX: false, includeScreenshot: true, activation: 'never' },
      { signal: NEVER },
    )
  })

  it('maps the runtime tree text and hands the screenshot bytes to the encoder', async () => {
    const { port, encode, getAppState } = makePort()
    getAppState.mockImplementation(async () => snapshotFixture({ tree: 'text', screenshot: 'available' }))
    const observation = await port.observe('session-1', { tree: true, screenshot: true }, NEVER)
    expect(observation.snapshotId).toBe('snap-1')
    expect(observation.window).toEqual({ id: 'win-1', title: 'Notes' })
    expect(observation.tree).toEqual({
      text: '12 button Submit [Send draft] {pressKey}\n13 staticText Drafting hints',
      truncated: [],
    })
    expect(encode).toHaveBeenCalledTimes(1)
    expect(encode).toHaveBeenCalledWith(new Uint8Array([137, 80, 78, 71]))
    expect(observation.image).toEqual(FAKE_IMAGE)
  })

  it('renders one line per element when the runtime text is absent', async () => {
    const { port, getAppState } = makePort()
    getAppState.mockImplementation(async () => snapshotFixture({ tree: 'elements' }))
    const observation = await port.observe('session-1', { tree: true, screenshot: false }, NEVER)
    expect(observation.tree?.text).toBe('12 button Submit [Send draft] {pressKey}\n13 staticText Drafting hints')
    expect(observation.tree?.truncated).toEqual(['nodes'])
  })

  it('keeps no tree and no image when the runtime cannot produce them', async () => {
    const { port, encode, getAppState } = makePort()
    getAppState.mockImplementation(async () => snapshotFixture({ tree: 'unavailable' }))
    const observation = await port.observe('session-1', { tree: true, screenshot: true }, NEVER)
    expect(observation.tree).toBeUndefined()
    expect(observation.image).toBeUndefined()
    expect(encode).not.toHaveBeenCalled()
  })

  it('drops the image when the encoder gives up (R11 ladder end)', async () => {
    const { port, encode, getAppState } = makePort()
    getAppState.mockImplementation(async () => snapshotFixture({ screenshot: 'available' }))
    encode.mockImplementation(async () => undefined)
    const observation = await port.observe('session-1', { tree: true, screenshot: true }, NEVER)
    expect(observation.image).toBeUndefined()
  })

  it('an upstream error rejects with the code on an adapter error (R15)', async () => {
    const { port, getAppState } = makePort()
    getAppState.mockImplementation(async () => {
      throw new ComputerUseError('STALE_SNAPSHOT', 'the snapshot is stale', {})
    })
    const error = await port.observe('session-1', { tree: true, screenshot: false }, NEVER).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).code).toBe('STALE_SNAPSHOT')
    expect((error as AdapterError).message).toContain('the snapshot is stale')
  })
})

interface ActionCase {
  label: string
  action: ComputerAction
  wire: Action
}

const ACTION_CASES: ActionCase[] = [
  {
    label: 'click by element with button and count',
    action: { kind: 'click', element: '12', button: 'right', count: 2 },
    wire: { type: 'click', appSessionId: 'session-1', snapshotId: 'snap-1', elementId: '12', button: 'right', count: 2, allowGlobalInput: false },
  },
  {
    label: 'click by screenshot coordinates',
    action: { kind: 'click', x: 10, y: 20 },
    wire: { type: 'click', appSessionId: 'session-1', snapshotId: 'snap-1', x: 10, y: 20, allowGlobalInput: false },
  },
  {
    label: 'press-key',
    action: { kind: 'press-key', key: 'Return' },
    wire: { type: 'pressKey', appSessionId: 'session-1', snapshotId: 'snap-1', key: 'Return', allowGlobalInput: false },
  },
  {
    label: 'type',
    action: { kind: 'type', text: 'hello' },
    wire: { type: 'typeText', appSessionId: 'session-1', snapshotId: 'snap-1', text: 'hello', allowGlobalInput: false },
  },
  {
    label: 'scroll',
    action: { kind: 'scroll', direction: 'down', pages: 3 },
    wire: { type: 'scroll', appSessionId: 'session-1', snapshotId: 'snap-1', direction: 'down', pages: 3, allowGlobalInput: false },
  },
  {
    label: 'scroll on an element',
    action: { kind: 'scroll', direction: 'up', pages: 1, element: '13' },
    wire: { type: 'scroll', appSessionId: 'session-1', snapshotId: 'snap-1', direction: 'up', pages: 1, elementId: '13', allowGlobalInput: false },
  },
  {
    label: 'drag',
    action: { kind: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } },
    wire: { type: 'drag', appSessionId: 'session-1', snapshotId: 'snap-1', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, allowGlobalInput: false },
  },
  {
    label: 'set-value',
    action: { kind: 'set-value', element: '12', value: 'new text' },
    wire: { type: 'setValue', appSessionId: 'session-1', snapshotId: 'snap-1', elementId: '12', value: 'new text', allowGlobalInput: false },
  },
  {
    label: 'perform',
    action: { kind: 'perform', element: '12', action: 'AXPress' },
    wire: { type: 'performSecondaryAction', appSessionId: 'session-1', snapshotId: 'snap-1', elementId: '12', actionId: 'AXPress', allowGlobalInput: false },
  },
]

describe('act', () => {
  it.each(ACTION_CASES)('maps $label with allowGlobalInput false (R9)', async ({ action, wire }) => {
    const { port, act } = makePort()
    const result = await port.act('session-1', 'snap-1', action, NEVER)
    expect(act).toHaveBeenCalledWith(wire, { signal: NEVER })
    expect(result).toEqual({ status: 'completed', effect: 'applied' })
  })

  it('E8: an upstream ComputerUseError comes back as a failed result with the upstream code', async () => {
    const { port, act } = makePort()
    act.mockImplementation(async () => {
      throw new ComputerUseError('UNSUPPORTED_CAPABILITY', 'global input is disabled', { effect: 'none' })
    })
    const result = await port.act('session-1', 'snap-1', { kind: 'press-key', key: 'ctrl+s' }, NEVER)
    expect(result).toEqual({
      status: 'failed',
      code: 'UNSUPPORTED_CAPABILITY',
      message: 'global input is disabled',
      effect: 'none',
    })
  })

  it('E7: a failure with a possible effect keeps the effect so the model knows not to retry blindly (R8/R15)', async () => {
    const { port, act } = makePort()
    act.mockImplementation(async () => {
      throw new ComputerUseError('TIMEOUT', 'the action timed out', { effect: 'possible' })
    })
    const result = await port.act('session-1', 'snap-1', { kind: 'type', text: 'hi' }, NEVER)
    expect(result).toEqual({
      status: 'failed',
      code: 'TIMEOUT',
      message: 'the action timed out',
      effect: 'possible',
    })
  })

  it('a completed action carries the mapped post-action observation (R8)', async () => {
    const { port, act, encode } = makePort()
    act.mockImplementation(async () => ({
      status: 'completed' as const,
      observation: { status: 'available' as const, snapshot: snapshotFixture({ tree: 'text', screenshot: 'available' }) },
    }))
    const result = await port.act('session-1', 'snap-1', { kind: 'type', text: 'hi' }, NEVER)
    expect(result.status).toBe('completed')
    if (result.status !== 'completed') return
    expect(result.effect).toBe('applied')
    expect(result.observation?.snapshotId).toBe('snap-1')
    expect(result.observation?.tree?.text).toContain('12 button Submit')
    expect(result.observation?.image).toEqual(FAKE_IMAGE)
    expect(encode).toHaveBeenCalledWith(new Uint8Array([137, 80, 78, 71]))
  })

  it('a non-upstream error is re-thrown unchanged', async () => {
    const { port, act } = makePort()
    const boom = new Error('transport died')
    act.mockImplementation(async () => {
      throw boom
    })
    await expect(port.act('session-1', 'snap-1', { kind: 'type', text: 'hi' }, NEVER)).rejects.toBe(boom)
  })
})

describe('requestAccess', () => {
  it('asks for every reported permission and answers the fresh status', async () => {
    const { port, getPermissionStatus, requestPermissions, getCapabilities } = makePort()
    getPermissionStatus
      .mockImplementationOnce(async () => STUB_PERMISSIONS)
      .mockImplementationOnce(async () => ({
        permissions: [permissionOf('accessibility', 'granted'), permissionOf('screenRecording', 'granted')],
      }))
    getCapabilities.mockImplementation(async () => ({
      platform: 'darwin' as const,
      capabilities: [
        { name: 'accessibility' as const, availability: { status: 'available' as const } },
        { name: 'screenshot' as const, availability: { status: 'available' as const } },
      ],
    }))
    const status = await port.requestAccess(NEVER)
    expect(requestPermissions).toHaveBeenCalledTimes(1)
    expect(requestPermissions).toHaveBeenCalledWith(
      { ids: ['accessibility', 'screenRecording'] },
      { signal: NEVER },
    )
    expect(status.permissions).toEqual([
      { id: 'accessibility', label: 'accessibility', status: 'granted' },
      { id: 'screenRecording', label: 'screenRecording', status: 'granted' },
    ])
    expect(status.capabilities).toEqual(['accessibility', 'screenshot'])
  })

  it('with no permission ids it returns the status without asking (Windows, Linux X11)', async () => {
    const { port, getPermissionStatus, requestPermissions } = makePort()
    getPermissionStatus.mockImplementation(async () => ({ permissions: [] }))
    const status = await port.requestAccess(NEVER)
    expect(requestPermissions).not.toHaveBeenCalled()
    expect(status.permissions).toEqual([])
  })

  it('an upstream error during the request rejects with the code (R15)', async () => {
    const { port, requestPermissions } = makePort()
    requestPermissions.mockImplementation(async () => {
      throw new ComputerUseError('TIMEOUT', 'the user never finished the dialog', {})
    })
    const error = await port.requestAccess(NEVER).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).code).toBe('TIMEOUT')
  })
})

describe('lifecycle', () => {
  it('close() closes the started client and is safe twice', async () => {
    const { port, client } = makePort()
    await port.status()
    await port.close()
    expect(client.close).toHaveBeenCalledTimes(1)
    await port.close()
    expect(client.close).toHaveBeenCalledTimes(1)
  })

  it('an already-aborted signal is forwarded into the SDK call', async () => {
    const { port, getAppState } = makePort()
    const controller = new AbortController()
    controller.abort()
    await port.observe('session-1', { tree: true, screenshot: false }, controller.signal)
    expect(getAppState).toHaveBeenCalledWith(
      { appSessionId: 'session-1', includeAX: true, includeScreenshot: false, activation: 'never' },
      { signal: controller.signal },
    )
    const signal = getAppState.mock.calls[0]?.[1]?.signal
    expect(signal?.aborted).toBe(true)
  })
})
