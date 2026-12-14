import { describe, expect, it } from 'vitest'

import type { UpdateStatus as UpdateStatusPayload } from '@infinia/v2-protocol'

import { UpdateEngine, UpdateEngineError } from './update-engine.js'
import type { UpdateAvailabilityLike, UpdateEngineLike } from './update.js'
import { UpdateMonitor } from './update.js'

// Spec S-20 R15/R17 (disabled builds answer constant idle) and the push
// fan-out of the `platform:updateState` projection (R14 shape).

class FakeEngine implements UpdateEngineLike {
  current: UpdateStatusPayload = { currentVersion: '1.2.0', status: 'idle' }
  checkResult: Promise<string | null> = Promise.resolve(null)
  checks = 0
  installCalls = 0
  subscribed = 0

  status(): UpdateStatusPayload {
    return { ...this.current }
  }

  subscribe(_listener: (status: UpdateStatusPayload) => void): () => void {
    this.subscribed += 1
    return () => {
      this.subscribed -= 1
    }
  }

  async check(): Promise<string | null> {
    this.checks += 1
    return this.checkResult
  }

  async awaitDownload(_onProgress: (progress: number) => void): Promise<void> {
    return undefined
  }

  install(): UpdateStatusPayload {
    this.installCalls += 1
    return this.current
  }
}

describe('UpdateMonitor without an engine (dev / Linux, R15/R17)', () => {
  it('answers every check with the constant idle projection', async () => {
    const monitor = new UpdateMonitor({ currentVersion: '1.2.0' })
    expect(monitor.getStatus()).toEqual({ currentVersion: '1.2.0', status: 'idle' })
    await expect(monitor.check()).resolves.toEqual({ currentVersion: '1.2.0', status: 'idle' })
  })

  it('refuses installs with UPDATE_CONFLICT (S-14 R28 semantics)', async () => {
    const monitor = new UpdateMonitor({ currentVersion: '1.2.0' })
    await expect(monitor.install()).rejects.toThrow(UpdateEngineError)
  })

  it('has no control handlers and records listeners without an engine', () => {
    const monitor = new UpdateMonitor({ currentVersion: '1.2.0' })
    expect(() => monitor.controlHandlers()).toThrow('no update engine')
    const push: UpdateStatusPayload[] = []
    const off = monitor.onState((status) => push.push(status))
    off()
    expect(push).toEqual([])
  })
})

describe('UpdateMonitor with an engine', () => {
  it('delegates check and returns the settled projection', async () => {
    const engine = new FakeEngine()
    const monitor = new UpdateMonitor({ engine, currentVersion: '1.2.0' })
    engine.checkResult = Promise.resolve('1.3.0')
    engine.current = { currentVersion: '1.2.0', status: 'downloading', latestVersion: '1.3.0', progress: 0 }
    await expect(monitor.check()).resolves.toEqual({
      currentVersion: '1.2.0',
      status: 'downloading',
      latestVersion: '1.3.0',
      progress: 0,
    })
    expect(engine.checks).toBe(1)
  })

  it('delegates install to the engine (only ready passes, R30)', async () => {
    const engine = new FakeEngine()
    const monitor = new UpdateMonitor({ engine, currentVersion: '1.2.0' })
    engine.current = { currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' }
    await expect(monitor.install()).resolves.toEqual(engine.current)
    expect(engine.installCalls).toBe(1)
  })

  it('subscribes to the engine once and fans out to every listener', () => {
    const engine = new FakeEngine()
    const monitor = new UpdateMonitor({ engine, currentVersion: '1.2.0' })
    const pushes: UpdateStatusPayload[] = []
    const offA = monitor.onState((status) => pushes.push(status))
    const offB = monitor.onState((status) => pushes.push(status))
    expect(engine.subscribed).toBe(1)
    offA()
    offB()
    expect(engine.subscribed).toBe(0)
  })

  it('resubscribes lazily after the last listener leaves', () => {
    const engine = new FakeEngine()
    const monitor = new UpdateMonitor({ engine, currentVersion: '1.2.0' })
    const off = monitor.onState(() => undefined)
    off()
    monitor.onState(() => undefined)
    expect(engine.subscribed).toBe(1)
  })

  it('exposes the control handlers over the engine (更新桥通道)', () => {
    const engine = new UpdateEngine({
      updater: {
        setFeedURL: () => undefined,
        checkForUpdates: () => undefined,
        quitAndInstall: () => undefined,
        on: () => undefined,
      },
      feedUrl: 'https://releases.example.com',
      currentVersion: '1.2.0',
    })
    const monitor = new UpdateMonitor({ engine, currentVersion: '1.2.0' })
    const handlers = monitor.controlHandlers()
    expect(typeof handlers.check).toBe('function')
    expect(typeof handlers.download).toBe('function')
    expect(typeof handlers.install).toBe('function')
  })
})

// 〔2026-12-13 补 · 发布卡〕 the manual availability mode: an unsigned macOS
// build never starts the Squirrel auto-install it cannot finish — the
// monitor drives the availability checker, fans the projection out to the
// push listeners and refuses installs with UPDATE_CONFLICT.
describe('UpdateMonitor with an availability checker (unsigned build)', () => {
  function fakeChecker(result: UpdateStatusPayload, calls: { count: number } = { count: 0 }): UpdateAvailabilityLike & { result: UpdateStatusPayload } {
    return {
      result,
      get check() {
        return async (): Promise<UpdateStatusPayload> => {
          calls.count += 1
          return this.result
        }
      },
    }
  }

  it('projects the available status with the manual download info', async () => {
    const checker = fakeChecker({
      currentVersion: '1.2.0',
      status: 'available',
      latestVersion: '1.3.0',
      notes: 'Features and fixes.',
      downloadUrl: 'https://www.infinia.fyi/downloads/1.3.0/Infinia-1.3.0-universal-mac.zip',
    })
    const monitor = new UpdateMonitor({ availability: checker, currentVersion: '1.2.0' })
    await expect(monitor.check()).resolves.toEqual(checker.result)
    expect(monitor.getStatus()).toEqual(checker.result)
  })

  it('fans the availability projection out to the push listeners', async () => {
    const checker = fakeChecker({ currentVersion: '1.2.0', status: 'idle' })
    const monitor = new UpdateMonitor({ availability: checker, currentVersion: '1.2.0' })
    const pushes: UpdateStatusPayload[] = []
    monitor.onState((status) => pushes.push(status))
    await monitor.check()
    expect(pushes).toEqual([{ currentVersion: '1.2.0', status: 'idle' }])
  })

  it('answers a concurrent second check from the in-flight state without refetching', async () => {
    const calls: { count: number } = { count: 0 }
    const release: { fn: (() => void) | null } = { fn: null }
    const checker: UpdateAvailabilityLike = {
      check: () =>
        new Promise<UpdateStatusPayload>((resolve) => {
          calls.count += 1
          release.fn = () => resolve({ currentVersion: '1.2.0', status: 'available', latestVersion: '1.3.0' })
        }),
    }
    const monitor = new UpdateMonitor({ availability: checker, currentVersion: '1.2.0' })
    const first = monitor.check()
    await expect(monitor.check()).resolves.toEqual({ currentVersion: '1.2.0', status: 'idle' })
    release.fn?.()
    await expect(first).resolves.toEqual({ currentVersion: '1.2.0', status: 'available', latestVersion: '1.3.0' })
    expect(calls.count).toBe(1)
  })

  it('refuses installs with UPDATE_CONFLICT (never starts the unfinished auto-install)', async () => {
    const checker = fakeChecker({ currentVersion: '1.2.0', status: 'available', latestVersion: '1.3.0' })
    const monitor = new UpdateMonitor({ availability: checker, currentVersion: '1.2.0' })
    await expect(monitor.install()).rejects.toThrow(/cannot auto-install unsigned updates/)
    await expect(monitor.install()).rejects.toThrow(UpdateEngineError)
  })

  it('has no control handlers (no pipe is advertised without an engine)', () => {
    const checker = fakeChecker({ currentVersion: '1.2.0', status: 'idle' })
    const monitor = new UpdateMonitor({ availability: checker, currentVersion: '1.2.0' })
    expect(() => monitor.controlHandlers()).toThrow('no update engine')
  })
})
