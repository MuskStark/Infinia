import { describe, expect, it } from 'vitest'

import { FakeFsPort, FakeStorePort, type Clock, type Event } from '@infinia/v2-protocol'

import { fold } from '../session/fold.js'
import type { SessionState } from '../session/state.js'
import { DataBackupService, RESTORE_STAGING_DIR, applyStagedRestore, markdownFileName, sanitizeFileBase } from './backup.js'
import type { ArchiveCodec } from './ports.js'

/**
 * Data-maintenance service tests (specs/settings R41; examples E41, specs/web
 * E187 修订, specs/http 路由表「数据」rows). The codec is a transparent JSON
 * stand-in — the real store-method zip is adapter-tested; the behaviour under
 * test here is the packing/staging/import/reset orchestration.
 */

const noopTimer = { cancel: () => {} }
const CLOCK: Clock = {
  now: () => Date.parse('2026-12-13T12:00:00.000Z'),
  setTimeout: () => noopTimer,
  clearTimeout: () => {},
}

/** Transparent codec: entries serialized as one JSON document, bytes as arrays. */
const CODEC: ArchiveCodec = {
  pack: (entries) =>
    new TextEncoder().encode(
      JSON.stringify(entries.map((entry) => ({ path: entry.path, bytes: Array.from(entry.bytes) }))),
    ),
  unpack: (archive) => {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(archive))
    if (!Array.isArray(parsed)) throw new Error('corrupt archive')
    return (parsed as { path: string; bytes: number[] }[]).map((entry) => ({
      path: entry.path,
      bytes: Uint8Array.from(entry.bytes),
    }))
  },
}

interface SessionSummary {
  id: string
  archived: boolean
  updatedAt: string | null
}

/** Minimal session service double over folded states. */
class FakeSessions {
  removed: string[] = []
  constructor(private readonly states: SessionState[]) {}
  list(): SessionState[] {
    return this.states
  }
  async remove(sessionId: string): Promise<void> {
    this.removed.push(sessionId)
  }
  summaries(): SessionSummary[] {
    return this.states.map((state) => ({ id: state.id, archived: state.archived, updatedAt: state.updatedAt }))
  }
}

/** One created (+ optionally titled/archived) session state. */
function stateOf(id: string, title: string, archived: boolean): SessionState {
  const frames: Event[] = [
    { seq: 1, ts: '2026-12-01T10:00:00.000Z', sessionId: id, turnId: null, type: 'session.created', payload: { sessionId: id } },
    {
      seq: 2,
      ts: '2026-12-04T18:30:00.000Z',
      sessionId: id,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: id, patch: { title, archived } },
    },
    {
      seq: 3,
      ts: '2026-12-04T18:31:00.000Z',
      sessionId: id,
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '你好' } },
    },
  ]
  return fold(frames)
}

function service(fs = new FakeFsPort(), sessions = new FakeSessions([]), dataDir = '/data', store: FakeStorePort = new FakeStorePort()): DataBackupService {
  return new DataBackupService({ store, fs, dataDir, codec: CODEC, clock: CLOCK, sessions })
}

describe('DataBackupService pack/backup (R41)', () => {
  it('packs every file under the data directory and skips the staging directory', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/data', 'infinia.sqlite', 'db-bytes')
    fs.seedFile('/data', 'logs/infinia.jsonl', '{"ts":"x"}')
    fs.seedFile('/data', 'uploads/u_1', 'png-bytes')
    fs.seedFile('/data', `${RESTORE_STAGING_DIR}/infinia.sqlite`, 'stale')
    const packed = await service(fs).packDataDir(false)
    const entries = CODEC.unpack(packed.bytes)
    expect(entries.map((entry) => entry.path).sort()).toEqual(['infinia.sqlite', 'logs/infinia.jsonl', 'uploads/u_1'])
    expect(packed.file).toMatch(/^infinia-backup-2026-12-13T/)
  })

  it('the lean backup skips logs/ and snapshots/ but keeps uploads and the db', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/data', 'infinia.sqlite', 'db')
    fs.seedFile('/data', 'logs/infinia.jsonl', 'log')
    fs.seedFile('/data', 'snapshots/s_1/f', 'snap')
    fs.seedFile('/data', 'uploads/u_1', 'up')
    const entries = CODEC.unpack((await service(fs).packDataDir(true)).bytes)
    expect(entries.map((entry) => entry.path).sort()).toEqual(['infinia.sqlite', 'uploads/u_1'])
  })

  it('backupToDirectory writes the archive into the chosen directory', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/data', 'infinia.sqlite', 'db')
    const result = await service(fs).backupToDirectory('/tmp/backups', false)
    expect(result.bytes).toBeGreaterThan(0)
    const read = await fs.readBytes('/tmp/backups', result.file)
    expect(CODEC.unpack(read.bytes)).toHaveLength(1)
  })

  it('an unwritable backup directory raises UNPROCESSABLE_BACKUP_DIRECTORY', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/data', 'infinia.sqlite', 'db')
    fs.writeBytes = async (): Promise<{ bytesWritten: number }> => {
      throw new Error('disk full')
    }
    await expect(service(fs).backupToDirectory('/tmp/backups', false)).rejects.toMatchObject({
      code: 'UNPROCESSABLE_BACKUP_DIRECTORY',
    })
  })
})

describe('DataBackupService restore staging (R41)', () => {
  it('stages archive entries under restore-staged and the boot apply replaces paths', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/data', 'infinia.sqlite', 'live-db')
    const archive = CODEC.pack([
      { path: 'infinia.sqlite', bytes: new TextEncoder().encode('restored-db') },
      { path: 'logs/infinia.jsonl', bytes: new TextEncoder().encode('{}') },
    ])
    const svc = service(fs)
    await svc.stageArchive(archive)
    // Nothing replaced yet — the live db stays until boot.
    expect((await fs.readFile('/data', 'infinia.sqlite')).content).toBe('live-db')
    const applied = await svc.applyStagedRestore()
    expect(applied).toBe(2)
    expect((await fs.readFile('/data', 'infinia.sqlite')).content).toBe('restored-db')
    expect((await fs.readFile('/data', 'logs/infinia.jsonl')).content).toBe('{}')
    expect(await fs.stat('/data', RESTORE_STAGING_DIR)).toBeNull()
    // A second boot finds nothing pending.
    expect(await applyStagedRestore(fs, '/data')).toBe(0)
  })

  it('a corrupt archive stages nothing (UNPROCESSABLE_BACKUP_INVALID)', async () => {
    const fs = new FakeFsPort()
    await expect(service(fs).stageArchive(new TextEncoder().encode('not-an-archive'))).rejects.toMatchObject({
      code: 'UNPROCESSABLE_BACKUP_INVALID',
    })
    expect(await fs.stat('/data', RESTORE_STAGING_DIR)).toBeNull()
  })

  it('restoreFromFile reads the chosen file and stages it', async () => {
    const fs = new FakeFsPort()
    fs.seedFile('/backups', 'infinia-backup-x.zip', JSON.stringify([{ path: 'infinia.sqlite', bytes: new TextEncoder().encode('db2') }]))
    await service(fs).restoreFromFile('/backups/infinia-backup-x.zip')
    expect(await fs.stat('/data', `${RESTORE_STAGING_DIR}/infinia.sqlite`)).not.toBeNull()
  })

  it('restoreFromFile on a missing file raises UNPROCESSABLE_BACKUP_INVALID', async () => {
    const fs = new FakeFsPort()
    await expect(service(fs).restoreFromFile('/backups/missing.zip')).rejects.toMatchObject({
      code: 'UNPROCESSABLE_BACKUP_INVALID',
    })
  })
})

describe('DataBackupService export/import (specs/http DataExport)', () => {
  it('exports every KV key except the secret prefixes', async () => {
    const store = new FakeStorePort()
    await store.set('settings/document', { appearance: { theme: 'dark' } })
    await store.set('providers/secret/p_1', { apiKey: 'sk-secret' })
    await store.set('data/secret/webdav', { secret: 'app-password' })
    await store.set('usage/cache', { version: 2 })
    const exported = await service(new FakeFsPort(), new FakeSessions([]), '/data', store).exportDocument()
    expect(exported.format).toBe('infinia-data-export')
    expect(exported.version).toBe(1)
    expect(Object.keys(exported.keys).sort()).toEqual(['settings/document', 'usage/cache'])
    expect(exported.exportedAt).toBe('2026-12-13T12:00:00.000Z')
  })

  it('merge import sets keys and keeps the rest; replace wipes first', async () => {
    const store = new FakeStorePort()
    await store.set('settings/document', { old: true })
    await store.set('usage/cache', { v: 1 })
    const svc = new DataBackupService({ store, fs: new FakeFsPort(), dataDir: '/data', codec: CODEC, clock: CLOCK, sessions: new FakeSessions([]) })
    const imported = await svc.importDocument(
      { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { 'settings/document': { new: true }, 'budget/x': 5 } },
      'merge',
    )
    expect(imported).toEqual({ imported: 2 })
    expect(await store.get('usage/cache')).toEqual({ v: 1 })
    expect(await store.get('settings/document')).toEqual({ new: true })
    const second = await svc.importDocument(
      { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { 'projects/last': null } },
      'replace',
    )
    expect(second).toEqual({ imported: 1 })
    expect(await store.get('settings/document')).toBeNull()
    expect(await store.get('projects/last')).toBeNull()
  })

  it('refuses non-export payloads and secret keys (INVALID_BODY)', async () => {
    const svc = service()
    await expect(svc.importDocument({ format: 'other' }, 'merge')).rejects.toMatchObject({ code: 'INVALID_BODY' })
    await expect(
      svc.importDocument(
        { format: 'infinia-data-export', version: 1, exportedAt: 'x', keys: { 'providers/secret/p_1': { apiKey: 'x' } } },
        'merge',
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BODY' })
  })
})

describe('DataBackupService cache clear + reset (specs/web R92 修订)', () => {
  it('clearCache deletes only the usage fold cache', async () => {
    const store = new FakeStorePort()
    await store.set('usage/cache', { v: 1 })
    await store.set('settings/document', { keep: true })
    await service(new FakeFsPort(), new FakeSessions([]), '/data', store).clearCache()
    expect(await store.get('usage/cache')).toBeNull()
    expect(await store.get('settings/document')).toEqual({ keep: true })
  })

  it('reset removes every session and every KV key', async () => {
    const store = new FakeStorePort()
    await store.set('settings/document', { x: 1 })
    await store.set('providers/secret/p_1', { apiKey: 'gone-too' })
    const sessions = new FakeSessions([stateOf('s_1', 'live', false), stateOf('s_2', 'archived', true)])
    const svc = new DataBackupService({ store, fs: new FakeFsPort(), dataDir: '/data', codec: CODEC, clock: CLOCK, sessions })
    await svc.reset()
    expect(sessions.removed.sort()).toEqual(['s_1', 's_2'])
    expect(await store.list('')).toEqual([])
  })
})

describe('markdown exports (specs/web R92 修订)', () => {
  it('writes one file per session into the requested directory', async () => {
    const fs = new FakeFsPort()
    const sessions = new FakeSessions([stateOf('s_1', '旧调研', false), stateOf('s_2', '', false)])
    const svc = new DataBackupService({ store: new FakeStorePort(), fs, dataDir: '/data', codec: CODEC, clock: CLOCK, sessions })
    const written = await svc.exportMarkdownToDirectory('/vault')
    expect(written.files).toEqual(['旧调研-s_1.md', 'untitled-s_2.md'])
    expect((await fs.readFile('/vault', '旧调研-s_1.md')).content).toContain('# 旧调研')
    // The Obsidian panel reuses the same writer with a subdirectory path.
    const vault = await svc.exportMarkdownToDirectory('/obsidian-vault/Infinia')
    expect(vault.files).toEqual(['旧调研-s_1.md', 'untitled-s_2.md'])
    expect((await fs.readFile('/obsidian-vault/Infinia', '旧调研-s_1.md')).content).toContain('# 旧调研')
  })

  it('combinedMarkdown joins all sessions for the browser download branch', () => {
    const sessions = new FakeSessions([stateOf('s_1', 'A', false), stateOf('s_2', 'B', false)])
    const combined = new DataBackupService({
      store: new FakeStorePort(),
      fs: new FakeFsPort(),
      dataDir: '/data',
      codec: CODEC,
      clock: CLOCK,
      sessions,
    }).combinedMarkdown()
    expect(combined).toContain('# A')
    expect(combined).toContain('# B')
    expect(combined).toContain('\n\n---\n\n')
  })

  it('sanitizes titles and derives the file name from title + id', () => {
    expect(sanitizeFileBase('a/b:c*d?"<>|')).toBe('a b c d')
    expect(sanitizeFileBase('  ')).toBe('untitled')
    expect(markdownFileName(stateOf('s_9', '我的 会话', false))).toBe('我的 会话-s_9.md')
  })
})

describe('fs-typed fakes sanity', () => {
  it('keeps the fake sessions double honest', () => {
    const sessions = new FakeSessions([stateOf('s_1', 'x', true)])
    const summaries: SessionSummary[] = sessions.summaries()
    expect(summaries[0]).toEqual({ id: 's_1', archived: true, updatedAt: '2026-12-04T18:31:00.000Z' })
  })
})
