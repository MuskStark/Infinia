import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IPC_CHANNELS } from '../ipc-channels.js'

// Overlay preload surface test (specs/qrsync R11, E16f) — no real Electron.
// The `electron` module is mocked so importing the overlay preload captures
// what it would hand to `contextBridge.exposeInMainWorld` and every send it
// would make: exactly two functions on exactly one channel, nothing else.

const electron = vi.hoisted(() => {
  const state = {
    exposedName: '',
    exposedApi: null as unknown,
    sent: [] as Array<{ channel: string; payload: unknown }>,
  }
  return state
})

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (name: string, api: unknown) => {
      electron.exposedName = name
      electron.exposedApi = api
    },
  },
  ipcRenderer: {
    send: (channel: string, payload?: unknown) => {
      electron.sent.push({ channel, payload })
    },
  },
}))

import { REGION_SELECTED_CHANNEL } from './overlay-preload.js'

function bridge(): { report(drag: unknown): void; cancel(): void } {
  if (typeof electron.exposedApi !== 'object' || electron.exposedApi === null) {
    throw new Error('overlay preload did not expose the bridge')
  }
  return electron.exposedApi as { report(drag: unknown): void; cancel(): void }
}

beforeEach(() => {
  electron.sent = []
})

describe('overlay preload exposed surface (R13 baseline, R11 overlay)', () => {
  it('exposes the bridge under `infiniaRegionPicker`', () => {
    expect(electron.exposedName).toBe('infiniaRegionPicker')
  })

  it('exposes exactly report and cancel', () => {
    expect(Object.keys(bridge()).sort()).toEqual(['cancel', 'report'])
  })

  it('mirrors the shared regionSelected channel (never drifts)', () => {
    expect(REGION_SELECTED_CHANNEL).toBe(IPC_CHANNELS.regionSelected)
  })
})

describe('overlay preload sends', () => {
  it('report sends the raw drag on the dedicated channel', () => {
    const drag = {
      frame: { x: 0, y: 0, width: 1280, height: 800 },
      start: { x: 320, y: 200 },
      end: { x: 960, y: 600 },
    }
    bridge().report(drag)
    expect(electron.sent).toEqual([{ channel: 'platform:regionSelected', payload: drag }])
  })

  it('cancel sends null (Esc)', () => {
    bridge().cancel()
    expect(electron.sent).toEqual([{ channel: 'platform:regionSelected', payload: null }])
  })
})
