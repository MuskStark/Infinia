import { describe, expect, it } from 'vitest'

import {
  UpdateEngine,
  UpdateEngineError,
  type AutoUpdaterEventName,
  type AutoUpdaterLike,
  type DownloadProgressLike,
} from './update-engine.js'
import type { UpdateStatus } from '@infinia/v2-protocol'

// Spec S-20 更新器状态机 (R15–R19) and S-14 R29/R30 mapping, driven against a
// fake `autoUpdater` — no real Electron anywhere.

class FakeAutoUpdater implements AutoUpdaterLike {
  feedUrls: string[] = []
  checkCalls = 0
  installCalls = 0
  private readonly listeners = new Map<AutoUpdaterEventName, ((...args: unknown[]) => void)[]>()

  setFeedURL(options: { url: string }): void {
    this.feedUrls.push(options.url)
  }

  checkForUpdates(): void {
    this.checkCalls += 1
  }

  quitAndInstall(): void {
    this.installCalls += 1
  }

  on(event: AutoUpdaterEventName, listener: (...args: never[]) => void): void {
    const list = this.listeners.get(event) ?? []
    this.listeners.set(event, [...list, listener as (...args: unknown[]) => void])
  }

  emit(event: AutoUpdaterEventName, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }
}

function engineOver(updater: FakeAutoUpdater): UpdateEngine {
  return new UpdateEngine({ updater, feedUrl: 'https://releases.example.com/update/darwin/arm64/1.2.0', currentVersion: '1.2.0' })
}

describe('UpdateEngine machine', () => {
  it('installs the feed URL once at construction', () => {
    const updater = new FakeAutoUpdater()
    engineOver(updater)
    expect(updater.feedUrls).toEqual(['https://releases.example.com/update/darwin/arm64/1.2.0'])
    expect(updater.checkCalls).toBe(0)
  })

  it('starts from the idle projection with the current version only', () => {
    const local = engineOver(new FakeAutoUpdater())
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'idle' })
  })

  it('E10: check → available → progress ramp → downloaded ends on ready', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const pushes: UpdateStatus[] = []
    local.subscribe((status) => {
      pushes.push(status)
    })
    const check = local.check()
    updater.emit('checking-for-updates')
    updater.emit('update-available', { version: '1.3.0' })
    await expect(check).resolves.toBe('1.3.0')
    updater.emit('download-progress', { percent: 12.6 })
    updater.emit('download-progress', { percent: 100 })
    updater.emit('update-downloaded', { version: '1.3.0' })
    expect(local.status()).toEqual({
      currentVersion: '1.2.0',
      status: 'ready',
      latestVersion: '1.3.0',
    })
    expect(pushes.map((status) => status.status)).toEqual([
      'checking',
      'downloading',
      'downloading',
      'downloading',
      'ready',
    ])
    expect(pushes[3]).toEqual({ currentVersion: '1.2.0', status: 'downloading', latestVersion: '1.3.0', progress: 100 })
    expect(pushes[4]).toEqual({ currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' })
  })

  it('a check with no newer version returns null and lands back on idle', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-not-available', { version: '1.2.0' })
    await expect(check).resolves.toBeNull()
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'idle' })
  })

  it('E11: an updater error during checking rejects and reports failed', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('error', new Error('signature check failed'))
    await expect(check).rejects.toThrow('signature check failed')
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'failed' })
  })

  it('E11: an error during downloading keeps the known latestVersion on failed', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await check
    const download = local.awaitDownload(() => undefined)
    updater.emit('error', new Error('download interrupted'))
    await expect(download).rejects.toThrow('download interrupted')
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'failed', latestVersion: '1.3.0' })
  })

  it('ignores a check while a cycle is running or an update is ready', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    void local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await expect(local.check()).resolves.toBeNull()
    expect(updater.checkCalls).toBe(1)
    updater.emit('update-downloaded', { version: '1.3.0' })
    await expect(local.check()).resolves.toBeNull()
    expect(updater.checkCalls).toBe(1)
  })

  it('allows a manual re-check after a failure (R19)', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const first = local.check()
    updater.emit('error', new Error('network down'))
    await expect(first).rejects.toThrow('network down')
    const second = local.check()
    updater.emit('update-not-available', { version: '1.2.0' })
    await expect(second).resolves.toBeNull()
    expect(updater.checkCalls).toBe(2)
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'idle' })
  })

  it('a synchronous checkForUpdates throw lands on failed and rejects', async () => {
    const updater = new FakeAutoUpdater()
    updater.checkForUpdates = () => {
      throw new Error('no feed configured')
    }
    const local = engineOver(updater)
    await expect(local.check()).rejects.toThrow('no feed configured')
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'failed' })
  })

  it('an unnamed update-available version is only carried once downloaded', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', {})
    await expect(check).resolves.toBe('')
    expect(local.status().latestVersion).toBeUndefined()
    updater.emit('update-downloaded', { version: '1.3.1' })
    expect(local.status()).toEqual({ currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.1' })
  })
})

describe('UpdateEngine awaitDownload', () => {
  it('forwards the projection progress ramp to the caller', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await check
    const progress: number[] = []
    const download = local.awaitDownload((value) => {
      progress.push(value)
    })
    updater.emit('download-progress', { percent: 0 })
    updater.emit('download-progress', { percent: 50.4 })
    updater.emit('download-progress', { percent: 250 })
    updater.emit('download-progress', { percent: Number.NaN })
    updater.emit('update-downloaded', { version: '1.3.0' })
    await expect(download).resolves.toBeUndefined()
    expect(progress).toEqual([0, 50, 100])
  })

  it('answers an already finished download with one 100 tick', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await check
    updater.emit('update-downloaded', { version: '1.3.0' })
    const progress: number[] = []
    await expect(local.awaitDownload((value) => progress.push(value))).resolves.toBeUndefined()
    expect(progress).toEqual([100])
  })

  it('rejects when nothing is being downloaded', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    await expect(local.awaitDownload(() => undefined)).rejects.toThrow("no update is being downloaded (status 'idle')")
  })

  it('ignores non-numeric progress events', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await check
    const progress: number[] = []
    const download = local.awaitDownload((value) => progress.push(value))
    updater.emit('download-progress', {} satisfies DownloadProgressLike)
    updater.emit('update-downloaded', { version: '1.3.0' })
    await download
    expect(progress).toEqual([])
  })
})

describe('UpdateEngine install (S-14 R30)', () => {
  it('refuses to install outside ready with UPDATE_CONFLICT', () => {
    const local = engineOver(new FakeAutoUpdater())
    expect(() => local.install()).toThrow(UpdateEngineError)
    try {
      local.install()
    } catch (error) {
      expect((error as UpdateEngineError).code).toBe('UPDATE_CONFLICT')
      expect((error as UpdateEngineError).message).toContain("current status is 'idle'")
    }
  })

  it('delegates quitAndInstall on ready and returns the accepted projection', async () => {
    const updater = new FakeAutoUpdater()
    const local = engineOver(updater)
    const check = local.check()
    updater.emit('update-available', { version: '1.3.0' })
    await check
    updater.emit('update-downloaded', { version: '1.3.0' })
    const accepted = local.install()
    expect(updater.installCalls).toBe(1)
    expect(accepted).toEqual({ currentVersion: '1.2.0', status: 'ready', latestVersion: '1.3.0' })
  })
})
