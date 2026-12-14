import { describe, expect, it } from 'vitest'

import type { UpdateBridge } from './service.js'
import { UpdateError, UpdateService } from './service.js'
import { FakeUpdateBridge } from './fake-bridge.js'

/**
 * S-14 examples E28–E30 and rules R27–R31 at the service level: the browser
 * degradation to constant idle, the desktop bridge state machine
 * (checking → downloading → ready/failed) and the ready-gated install.
 */

const VERSION = '1.2.0'

/** One macrotask tick so a pending `check()` reaches its next state. */
async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

describe('UpdateService without a bridge (browser, R27/R28)', () => {
  it('E28: stays idle through check and refuses install with UPDATE_CONFLICT', async () => {
    const service = new UpdateService({ currentVersion: VERSION })
    expect(service.status()).toEqual({ currentVersion: VERSION, status: 'idle' })
    await service.check()
    expect(service.status()).toEqual({ currentVersion: VERSION, status: 'idle' })
    expect.assertions(5)
    try {
      await service.install()
    } catch (error) {
      expect(error).toBeInstanceOf(UpdateError)
      expect((error as UpdateError).code).toBe('UPDATE_CONFLICT')
    }
    expect(service.status()).toEqual({ currentVersion: VERSION, status: 'idle' })
  })
})

describe('UpdateService with a bridge (desktop, R29)', () => {
  it('E29/E30: check walks the bridge to ready, install delegates to the host', async () => {
    const bridge = new FakeUpdateBridge({ latestVersion: '1.3.0', progressSteps: [25, 75] })
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    await service.check()
    expect(bridge.checks).toBe(1)
    expect(bridge.progressEvents).toEqual([25, 75])
    const ready = service.status()
    expect(ready.status).toBe('ready')
    expect(ready.latestVersion).toBe('1.3.0')
    expect(ready.progress).toBeUndefined()
    const accepted = await service.install()
    expect(accepted).toEqual(ready)
    expect(bridge.installs).toBe(1)
  })

  it('surfaces checking/downloading/progress mid-flight and clears progress on ready', async () => {
    let resolveCheck!: (latest: string | null) => void
    let emitProgress!: (progress: number) => void
    let resolveDownload!: () => void
    const bridge: UpdateBridge = {
      check: () =>
        new Promise<string | null>((resolve) => {
          resolveCheck = resolve
        }),
      download: (onProgress) =>
        new Promise<void>((resolve) => {
          emitProgress = onProgress
          resolveDownload = resolve
        }),
      install: async () => undefined,
    }
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    const pending = service.check()
    await tick()
    expect(service.status().status).toBe('checking')
    resolveCheck('2.0.0')
    await tick()
    const downloading = service.status()
    expect(downloading.status).toBe('downloading')
    expect(downloading.latestVersion).toBe('2.0.0')
    expect(downloading.progress).toBe(0)
    emitProgress(42)
    expect(service.status().progress).toBe(42)
    resolveDownload()
    await pending
    const ready = service.status()
    expect(ready.status).toBe('ready')
    expect(ready.latestVersion).toBe('2.0.0')
    expect(ready.progress).toBeUndefined()
  })

  it('an up-to-date check returns to idle without latestVersion (R29)', async () => {
    const bridge = new FakeUpdateBridge({ latestVersion: null })
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    await service.check()
    expect(service.status()).toEqual({ currentVersion: VERSION, status: 'idle' })
  })

  it('a failed check lands on failed and install is refused (E30 对照)', async () => {
    const bridge = new FakeUpdateBridge({ failCheck: new Error('registry unreachable') })
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    await service.check()
    expect(service.status().status).toBe('failed')
    expect.assertions(2)
    try {
      await service.install()
    } catch (error) {
      expect((error as UpdateError).code).toBe('UPDATE_CONFLICT')
    }
  })

  it('install during downloading is 409 and the download is not interrupted (E30 对照)', async () => {
    let resolveDownload!: () => void
    let installs = 0
    const bridge: UpdateBridge = {
      check: async () => '2.0.0',
      download: (onProgress) =>
        new Promise<void>((resolve) => {
          onProgress(10)
          resolveDownload = resolve
        }),
      install: async () => {
        installs += 1
      },
    }
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    const pending = service.check()
    await tick()
    expect.assertions(4)
    try {
      await service.install()
    } catch (error) {
      expect((error as UpdateError).code).toBe('UPDATE_CONFLICT')
    }
    resolveDownload()
    await pending
    expect(service.status().status).toBe('ready')
    const accepted = await service.install()
    expect(accepted.status).toBe('ready')
    expect(installs).toBe(1)
  })

  it('a failed host install rolls the status back to failed (R30)', async () => {
    const bridge = new FakeUpdateBridge({
      latestVersion: '2.0.0',
      progressSteps: [100],
      failInstall: new Error('signature mismatch'),
    })
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    await service.check()
    const accepted = await service.install()
    expect(accepted.status).toBe('ready')
    await tick()
    expect(service.status().status).toBe('failed')
  })

  it('a check while busy is a no-op; failed or idle may re-check', async () => {
    const bridge = new FakeUpdateBridge({ latestVersion: null })
    const service = new UpdateService({ currentVersion: VERSION, bridge })
    const first = service.check()
    const second = service.check()
    await Promise.all([first, second])
    expect(bridge.checks).toBe(1)
    await service.check()
    expect(bridge.checks).toBe(2)
  })
})
