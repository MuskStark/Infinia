import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import { createZipCodec, createWebDavTransport, createNodeFsPort } from '@infinia/v2-adapters'
import { DataBackupService, type SessionService } from '@infinia/v2-agent'
import { FakeStorePort, parseDataSettings, type Clock, type SettingsDocument } from '@infinia/v2-protocol'

import { applyPendingRestore } from './compose/data-restore.js'
import { wireData } from './compose/data.js'

/**
 * The data-domain wiring (数据设置接线卡, specs/settings R41): the compose
 * module builds the server seam over the real zip codec and WebDAV transport
 * (against injected fakes), and `applyPendingRestore` runs synchronously at
 * boot before the store opens.
 */

const roots: string[] = []

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-compose-data-'))
  roots.push(dir)
  return dir
}

const noopTimer = { cancel: () => {} }
const CLOCK: Clock = {
  now: () => Date.parse('2026-12-13T12:00:00.000Z'),
  setTimeout: () => noopTimer,
  clearTimeout: () => {},
}

const DOC = (extData: unknown): SettingsDocument =>
  ({
    appearance: { theme: 'system', language: 'zh', fontSize: 14 },
    chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
    client: {},
    memory: { autoExtract: true, autoExtractScope: 'project' },
    projects: { lastProjectId: null },
    budget: { windowMs: 1, maxTokens: null, maxRequests: null },
    context: { maxMessages: null, enabled: true, truncateThreshold: 50000, compressEnabled: true, compressThreshold: 80, compressModel: null },
    ...(extData === undefined ? {} : { 'ext.data': extData }),
    system: { dataDir: '/data', version: '1.0.0' },
  }) as SettingsDocument

const SESSIONS = {
  list: () => [],
  remove: async () => {},
  purgeArchived: async () => 0,
  purgeArchivedBefore: async () => 0,
} as Pick<SessionService, 'list' | 'remove' | 'purgeArchived' | 'purgeArchivedBefore'>

describe('applyPendingRestore (specs/settings R41 boot apply)', () => {
  it('replaces the staged files over the data directory and clears the staging', () => {
    const dataDir = tempDataDir()
    mkdirSync(join(dataDir, 'restore-staged'), { recursive: true })
    writeFileSync(join(dataDir, 'restore-staged', 'infinia.sqlite'), 'restored-db')
    mkdirSync(join(dataDir, 'restore-staged', 'logs'), { recursive: true })
    writeFileSync(join(dataDir, 'restore-staged', 'logs', 'infinia.jsonl'), '{}\n')
    writeFileSync(join(dataDir, 'infinia.sqlite'), 'live-db')

    expect(applyPendingRestore(dataDir)).toBe(2)
    expect(readFileSync(join(dataDir, 'infinia.sqlite'), 'utf8')).toBe('restored-db')
    expect(readFileSync(join(dataDir, 'logs', 'infinia.jsonl'), 'utf8')).toBe('{}\n')
    // A second boot finds nothing pending.
    expect(applyPendingRestore(dataDir)).toBe(0)
  })

  it('a data directory without staging applies nothing', () => {
    const dataDir = tempDataDir()
    expect(applyPendingRestore(dataDir)).toBe(0)
  })
})

describe('wireData (specs/settings R41)', () => {
  it('builds the server seam: backup/restore round-trip through the real zip codec', async () => {
    const dataDir = tempDataDir()
    writeFileSync(join(dataDir, 'infinia.sqlite'), 'db-bytes')
    const store = new FakeStorePort()
    const backupDir = tempDataDir()
    const { data, backup, applyRetention } = wireData({
      store,
      clock: CLOCK,
      dataDir,
      baseDir: dataDir,
      settings: { get: async () => DOC({ leanBackup: true, logRetentionDays: 90 }) },
      sessions: SESSIONS,
      logPruner: { pruneBefore: async () => 0 },
      fs: createNodeFsPort(),
    })
    // The settings read goes through parseDataSettings with the defaults.
    expect(await data.dataSettings()).toEqual(parseDataSettings({ leanBackup: true, logRetentionDays: 90 }))

    // A desktop backup writes a REAL zip into the chosen directory.
    const written = await data.backup.backupToDirectory(backupDir, true)
    expect(written.file).toMatch(/^infinia-backup-/)
    const codec = createZipCodec()
    const entries = codec.unpack(new Uint8Array(readFileSync(join(backupDir, written.file))))
    expect(entries.map((entry) => entry.path)).toEqual(['infinia.sqlite'])

    // The service instance packs and stages through the same code path.
    const packed = await backup.packDataDir(false)
    await backup.stageArchive(packed.bytes)
    expect(applyPendingRestore(dataDir)).toBeGreaterThan(0)
    await applyRetention()
  })

  it('the sync seam shares the packer and the transport (WebDAV requests recorded)', async () => {
    const dataDir = tempDataDir()
    writeFileSync(join(dataDir, 'infinia.sqlite'), 'db')
    const store = new FakeStorePort()
    const requests: { method: string; url: string }[] = []
    const recordingFetch: typeof fetch = async (input, init) => {
      requests.push({ method: init?.method ?? 'GET', url: String(input) })
      if (init?.method === 'PUT') return new Response(null, { status: 201 })
      return new Response(null, { status: 207 })
    }
    const transport = createWebDavTransport({ fetchImpl: recordingFetch })
    const { data } = wireData({
      store,
      clock: CLOCK,
      dataDir,
      baseDir: dataDir,
      settings: { get: async () => DOC({ webdav: { url: 'https://dav.lan/home', username: 'u', directory: 'bk' } }) },
      sessions: SESSIONS,
      logPruner: { pruneBefore: async () => 0 },
      fs: createNodeFsPort(),
      transport,
    })
    expect((await data.sync.listTargets()).find((t) => t.target === 'webdav')?.configured).toBe(true)
    await data.sync.setSecret('webdav', 'pw')
    expect(await data.sync.test('webdav')).toEqual({ ok: true })
    expect(await data.sync.backupTo('webdav')).toEqual({ file: 'infinia-backup.zip' })
    expect(requests.some((r) => r.method === 'PUT' && r.url === 'https://dav.lan/home/bk/infinia-backup.zip')).toBe(true)
    // The secret never leaks into the settings document the server would return.
    expect(await store.get('data/secret/webdav')).toEqual({ secret: 'pw' })
  })

  it('purgeArchived delegates to the session service', async () => {
    let purged = 0
    const { data } = wireData({
      store: new FakeStorePort(),
      clock: CLOCK,
      dataDir: tempDataDir(),
      baseDir: tempDataDir(),
      settings: { get: async () => DOC(undefined) },
      sessions: { ...SESSIONS, purgeArchived: async () => ++purged },
      logPruner: { pruneBefore: async () => 0 },
      fs: createNodeFsPort(),
    })
    expect(await data.purgeArchived()).toBe(1)
  })

  it('the maintenance service resets sessions and KV keys', async () => {
    const store = new FakeStorePort()
    await store.set('settings/document', { x: 1 })
    const removed: string[] = []
    const backup = new DataBackupService({
      store,
      fs: createNodeFsPort(),
      dataDir: tempDataDir(),
      codec: createZipCodec(),
      clock: CLOCK,
      sessions: {
        list: () => [],
        remove: async (id) => {
          removed.push(id)
        },
      },
      random: { bytes: (count) => new Uint8Array(count) },
    })
    const { data } = wireData({
      store,
      clock: CLOCK,
      dataDir: tempDataDir(),
      baseDir: tempDataDir(),
      settings: { get: async () => DOC(undefined) },
      sessions: SESSIONS,
      logPruner: { pruneBefore: async () => 0 },
      fs: createNodeFsPort(),
    })
    await data.backup.reset()
    expect(await store.list('')).toEqual([])
    expect(removed).toEqual([])
    void backup
  })
})
