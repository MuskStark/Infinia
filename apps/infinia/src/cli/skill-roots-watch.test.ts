/// <reference types="node" />
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FakeLogger } from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { InMemoryEventBus } from '@infinia/v2-server'

import { watchInstalledSkillRoots, type SkillRootsHost } from './skill-roots.js'

/*
 * The installed packages' skill roots follow the ledger while the app runs
 * (found in the store walkthrough, card R10): they were applied once at boot,
 * so a skill package installed from the store stayed invisible until a
 * restart while its MCP servers appeared at once. The installer announces
 * every install, update and uninstall with a `store.changed` frame.
 */

let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'infinia-skill-roots-'))
})

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

interface Harness {
  host: SkillRootsHost
  bus: InMemoryEventBus
  logger: FakeLogger
  setRoots: ReturnType<typeof vi.fn>
  scan: ReturnType<typeof vi.fn>
  roots: string[]
  stop: () => void
}

function mount(options: { scan?: () => Promise<void> } = {}): Harness {
  const bus = new InMemoryEventBus()
  const logger = new FakeLogger()
  const setRoots = vi.fn()
  const scan = vi.fn(options.scan ?? (async () => undefined))
  const harness: Harness = {
    host: {
      dataDir: tmp,
      skills: { setDevSkillRoots: setRoots, scan },
      packageSkillRoots: async () => harness.roots,
    },
    bus,
    logger,
    setRoots,
    scan,
    roots: [],
    stop: () => undefined,
  }
  harness.stop = watchInstalledSkillRoots(harness.host, bus, logger)
  return harness
}

function storeChanged(kind: 'installed' | 'updated' | 'uninstalled', seq = 1): Event {
  return {
    seq,
    ts: '2026-12-12T00:00:00.000Z',
    sessionId: '',
    turnId: null,
    type: 'store.changed',
    payload: { kind, packageId: 'app.infinia.demo', version: '1.0.0' },
  }
}

/** Lets the started rescan run to its end. */
async function settle(): Promise<void> {
  for (let round = 0; round < 20; round++) await Promise.resolve()
}

describe('watchInstalledSkillRoots', () => {
  it('reapplies the installed roots and rescans on every store.changed frame', async () => {
    const h = mount()
    h.roots = ['/data/packages/app.infinia.a']
    h.bus.publish(storeChanged('installed'))
    await settle()
    expect(h.setRoots).toHaveBeenCalledTimes(1)
    expect(h.setRoots).toHaveBeenLastCalledWith(['/data/packages/app.infinia.a'])
    expect(h.scan).toHaveBeenCalledTimes(1)

    h.roots = ['/data/packages/app.infinia.a', '/data/packages/app.infinia.b']
    h.bus.publish(storeChanged('installed', 2))
    await settle()
    expect(h.setRoots).toHaveBeenLastCalledWith(['/data/packages/app.infinia.a', '/data/packages/app.infinia.b'])
    expect(h.scan).toHaveBeenCalledTimes(2)
    h.stop()
  })

  it('uninstalling the last package clears the roots (nothing stale stays a scan source)', async () => {
    const h = mount()
    h.roots = ['/data/packages/app.infinia.a']
    h.bus.publish(storeChanged('installed'))
    await settle()
    h.roots = []
    h.bus.publish(storeChanged('uninstalled', 2))
    await settle()
    expect(h.setRoots).toHaveBeenLastCalledWith([])
    expect(h.scan).toHaveBeenCalledTimes(2)
    h.stop()
  })

  it('keeps the development registrations ahead of the package roots', async () => {
    const plugin = join(tmp, 'dev-plugin')
    mkdirSync(join(plugin, 'skills', 'echo'), { recursive: true })
    mkdirSync(join(tmp, 'packages'), { recursive: true })
    writeFileSync(
      join(tmp, 'packages', 'dev.json'),
      JSON.stringify({ version: 1, devPlugins: [{ id: 'app.infinia.dev', path: plugin }] }),
    )
    const h = mount()
    h.roots = ['/data/packages/app.infinia.a']
    h.bus.publish(storeChanged('installed'))
    await settle()
    expect(h.setRoots).toHaveBeenLastCalledWith([plugin, '/data/packages/app.infinia.a'])
    h.stop()
  })

  it('ignores frames of other types', async () => {
    const h = mount()
    h.bus.publish({
      seq: 1,
      ts: '2026-12-12T00:00:00.000Z',
      sessionId: '',
      turnId: null,
      type: 'account.updated',
      payload: { state: 'signed-out', account: null, authorizing: null, lastErrorCode: null },
    })
    await settle()
    expect(h.scan).not.toHaveBeenCalled()
    h.stop()
  })

  it('a failing rescan is logged and never reaches the publisher', async () => {
    const h = mount({ scan: async () => Promise.reject(new Error('disk gone')) })
    h.roots = ['/data/packages/app.infinia.a']
    expect(() => h.bus.publish(storeChanged('installed'))).not.toThrow()
    await settle()
    expect(h.logger.entries.some((entry) => entry.level === 'warn')).toBe(true)
    h.stop()
  })

  it('frames arriving during a rescan coalesce into one more pass', async () => {
    const gate: { release: () => void } = { release: () => undefined }
    const h = mount({
      scan: () =>
        new Promise<void>((resolve) => {
          gate.release = () => resolve()
        }),
    })
    h.bus.publish(storeChanged('installed'))
    h.bus.publish(storeChanged('updated', 2))
    h.bus.publish(storeChanged('uninstalled', 3))
    await settle()
    expect(h.scan).toHaveBeenCalledTimes(1)
    gate.release()
    await settle()
    expect(h.scan).toHaveBeenCalledTimes(2)
    h.stop()
  })

  it('stops with its unsubscribe handle', async () => {
    const h = mount()
    h.stop()
    h.bus.publish(storeChanged('installed'))
    await settle()
    expect(h.scan).not.toHaveBeenCalled()
  })
})
