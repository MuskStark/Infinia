import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeStorePort, type SettingsDocument, type StorePort } from '@infinia/v2-protocol'

import { DataBackupService } from './backup.js'
import { DataError } from './errors.js'
import type { ArchiveCodec, BackupTransportConfig, BackupTransportPort } from './ports.js'
import { NUTSTORE_BASE_URL, SyncService, targetName } from './sync.js'

/**
 * Cloud backup-target service tests (specs/settings R41; specs/web R92 修订
 * WebDAV/坚果云 panels; specs/http TargetStatus). The transport is a
 * recording fake — no test touches the network.
 */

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

const TRANSPORT_OK: BackupTransportPort = {
  probe: async () => {},
  putFile: async () => {},
  getFile: async () => new TextEncoder().encode(JSON.stringify([{ path: 'infinia.sqlite', bytes: new Uint8Array([1]) }])),
}

const CODEC: ArchiveCodec = {
  pack: (entries) => new TextEncoder().encode(JSON.stringify(entries)),
  unpack: (archive) => JSON.parse(new TextDecoder().decode(archive)) as { path: string; bytes: Uint8Array }[],
}

const noopTimer = { cancel: () => {} }
const CLOCK = { now: () => Date.parse('2026-12-13T12:00:00.000Z'), setTimeout: () => noopTimer, clearTimeout: () => {} }

/** Packer over an empty data dir — the sync tests only need the call to happen. */
function makeSync(transport: BackupTransportPort, extData: unknown, store: StorePort = new FakeStorePort()): SyncService {
  const packer = new DataBackupService({
    store,
    fs: new FakeFsPort(),
    dataDir: '/data',
    codec: CODEC,
    clock: CLOCK,
    sessions: { list: () => [], remove: async () => {} },
    random: { bytes: (count) => new Uint8Array(count) },
  })
  return new SyncService({ store, settings: { get: async () => DOC(extData) }, transport, packer })
}

describe('target names and configs (R41)', () => {
  it('refuses unknown target names with TARGET_NOT_FOUND', () => {
    expect(targetName('webdav')).toBe('webdav')
    expect(() => targetName('s3')).toThrowError(DataError)
    expect(() => targetName('notion')).toThrowError(DataError)
    try {
      targetName('joplin')
      throw new Error('expected TARGET_NOT_FOUND')
    } catch (error) {
      expect((error as DataError).code).toBe('TARGET_NOT_FOUND')
    }
  })

  it('坚果云 resolves to the fixed service address', () => {
    expect(NUTSTORE_BASE_URL).toBe('https://dav.jianguoyun.com/dav/')
  })
})

describe('SyncService targets and secrets (R41 secret hygiene)', () => {
  it('lists both targets with configured/hasSecret from settings and store', async () => {
    const sync = makeSync(TRANSPORT_OK, { webdav: { url: 'https://dav.example/nas', username: 'me', directory: 'infinia' } })
    expect(await sync.listTargets()).toEqual([
      { target: 'webdav', configured: true, hasSecret: false },
      { target: 'nutstore', configured: false, hasSecret: false },
    ])
  })

  it('set/clear the secret through the store; the value never shows in status', async () => {
    const store = new FakeStorePort()
    const sync = makeSync(TRANSPORT_OK, { nutstore: { username: 'me@mail.com', directory: 'backups' } }, store)
    await sync.setSecret('nutstore', 'app-password')
    expect(await store.get('data/secret/nutstore')).toEqual({ secret: 'app-password' })
    expect((await sync.listTargets()).find((t) => t.target === 'nutstore')?.hasSecret).toBe(true)
    await sync.clearSecret('nutstore')
    expect((await sync.listTargets()).find((t) => t.target === 'nutstore')?.hasSecret).toBe(false)
  })
})

describe('SyncService test/backup/restore (R41)', () => {
  it('test answers ok for a configured target with a stored secret', async () => {
    const sync = makeSync(TRANSPORT_OK, { webdav: { url: 'https://dav.lan/', username: 'u', directory: 'infinia' } })
    await sync.setSecret('webdav', 'pw')
    expect(await sync.test('webdav')).toEqual({ ok: true })
  })

  it('test reports ok:false with the reason when the probe fails', async () => {
    const transport: BackupTransportPort = { ...TRANSPORT_OK, probe: async () => { throw new Error('401 Unauthorized') } }
    const sync = makeSync(transport, { webdav: { url: 'https://dav.lan/', username: 'u', directory: 'infinia' } })
    await sync.setSecret('webdav', 'pw')
    expect(await sync.test('webdav')).toEqual({ ok: false, error: '401 Unauthorized' })
  })

  it('test without config or secret raises UNPROCESSABLE_TARGET_UNCONFIGURED', async () => {
    const sync = makeSync(TRANSPORT_OK, undefined)
    await expect(sync.test('webdav')).rejects.toMatchObject({ code: 'UNPROCESSABLE_TARGET_UNCONFIGURED' })
    const partial = makeSync(TRANSPORT_OK, { webdav: { url: 'https://dav.lan/', username: 'u', directory: 'infinia' } })
    await expect(partial.test('webdav')).rejects.toMatchObject({ code: 'UNPROCESSABLE_TARGET_UNCONFIGURED' })
  })

  it('backupTo uploads the fixed file name with the resolved config', async () => {
    const seen: { config: BackupTransportConfig | null; name: string | null } = { config: null, name: null }
    const transport: BackupTransportPort = {
      ...TRANSPORT_OK,
      async putFile(config: BackupTransportConfig, _secret: string, fileName: string): Promise<void> {
        seen.config = config
        seen.name = fileName
        void _secret
      },
    }
    const sync = makeSync(transport, { leanBackup: true, webdav: { url: 'https://dav.lan/nas', username: 'u', directory: 'bk' } })
    await sync.setSecret('webdav', 'pw')
    expect(await sync.backupTo('webdav')).toEqual({ file: 'infinia-backup.zip' })
    expect(seen.config).toEqual({ base: 'https://dav.lan/nas', username: 'u', directory: 'bk' })
    expect(seen.name).toBe('infinia-backup.zip')
  })

  it('坚果云 backup resolves the fixed base from the nutstore group', async () => {
    const seen: { config: BackupTransportConfig | null } = { config: null }
    const transport: BackupTransportPort = {
      ...TRANSPORT_OK,
      async putFile(config: BackupTransportConfig, _secret: string, _fileName: string): Promise<void> {
        seen.config = config
        void _secret
        void _fileName
      },
    }
    const sync = makeSync(transport, { nutstore: { username: 'me@mail.com', directory: 'infinia' } })
    await sync.setSecret('nutstore', 'pw')
    await sync.backupTo('nutstore')
    expect(seen.config).toEqual({ base: 'https://dav.jianguoyun.com/dav/', username: 'me@mail.com', directory: 'infinia' })
  })

  it('a transport failure during backup raises UPSTREAM_TARGET_FAILED', async () => {
    const transport: BackupTransportPort = { ...TRANSPORT_OK, putFile: async () => { throw new Error('507') } }
    const sync = makeSync(transport, { webdav: { url: 'https://dav.lan/', username: 'u', directory: 'infinia' } })
    await sync.setSecret('webdav', 'pw')
    await expect(sync.backupTo('webdav')).rejects.toMatchObject({ code: 'UPSTREAM_TARGET_FAILED' })
  })

  it('restoreFrom hands the downloaded bytes to the staging callback', async () => {
    const sync = makeSync(TRANSPORT_OK, { webdav: { url: 'https://dav.lan/', username: 'u', directory: 'infinia' } })
    await sync.setSecret('webdav', 'pw')
    let staged: Uint8Array | null = null as Uint8Array | null
    await sync.restoreFrom('webdav', async (bytes) => {
      staged = bytes
    })
    expect(staged?.byteLength ?? 0).toBeGreaterThan(0)
  })
})
