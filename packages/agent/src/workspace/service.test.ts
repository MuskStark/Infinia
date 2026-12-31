import { describe, expect, it } from 'vitest'

import { FakeClock, FakeFsPort, FakeSnapshotStore, FakeStorePort, PortError } from '@infinia/v2-protocol'
import type {
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsPort,
  FsWriteResult,
  StorePort,
} from '@infinia/v2-protocol'

import { fold, initialState } from '../session/fold.js'
import type { SessionState } from '../session/state.js'
import { WorkspaceError } from './errors.js'
import { WorkspaceService } from './service.js'

/**
 * Workspace service tests (S-15 R16–R18 examples E18/E19, card 核心补全
 * item 4): binding persistence and validation, the lazy paginated tree, the
 * four preview kinds, the change list from a folded session state, the
 * simplified diff, and the snapshot-gated revert.
 */

const ROOT = '/tmp/ws'

function makeService(root?: string | null): { service: WorkspaceService; fs: FakeFsPort; store: FakeStorePort } {
  const fs = new FakeFsPort()
  const store = new FakeStorePort()
  return { fs, store, service: new WorkspaceService({ fs, store, clock: new FakeClock(), root }) }
}

function stateWithFileChanges(fileChanges: SessionState['fileChanges']): SessionState {
  const state = initialState()
  state.fileChanges.push(...fileChanges)
  return state
}

/** The shared rejection of every read/write stub below. */
function unsupported(): never {
  throw new PortError('NOT_FOUND', 'unsupported by this probe')
}

/**
 * Minimal `FsPort` probe for the bind checks: `FakeFsPort.stat(root, '.')`
 * cannot represent a missing root, so the E18 missing-directory case runs
 * against this stub whose `stat` answers `null` for unseeded roots.
 */
class RootProbeFs implements FsPort {
  readonly dirs = new Set<string>()

  seedDir(root: string): void {
    this.dirs.add(root)
  }

  readFile = async (): Promise<FileReadResult> => unsupported()
  readBytes = async (): Promise<FileBytesReadResult> => unsupported()
  writeFile = async (): Promise<FsWriteResult> => unsupported()
  writeBytes = async (): Promise<FsWriteResult> => unsupported()
  listDir = async (): Promise<FsEntry[]> => unsupported()
  rename = async (): Promise<void> => unsupported()
  link = async (): Promise<void> => unsupported()
  remove = async (): Promise<void> => unsupported()
  async stat(root: string, path: string): Promise<FileStat | null> {
    if (path !== '.') return null
    return this.dirs.has(root) ? { kind: 'directory', size: 0 } : null
  }
  async normalize(_root: string, path: string): Promise<string> {
    return path
  }
}

async function codeOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (error) {
    if (error instanceof WorkspaceError) return error.code
    throw error
  }
  return '<resolved>'
}

describe('binding (GET/PUT /workspace, R17/E18)', () => {
  it('starts unbound with nulls', async () => {
    const { service } = makeService()
    await expect(service.get()).resolves.toEqual({ rootPath: null, name: null })
  })

  it('binds a directory, derives the name and persists across instances', async () => {
    const { fs, store, service } = makeService()
    fs.seedDir(ROOT, '.')

    await expect(service.bind(ROOT)).resolves.toEqual({ rootPath: ROOT, name: 'ws' })
    await expect(service.get()).resolves.toEqual({ rootPath: ROOT, name: 'ws' })

    const reopened = new WorkspaceService({ fs, store, clock: new FakeClock() })
    await expect(reopened.get()).resolves.toEqual({ rootPath: ROOT, name: 'ws' })
  })

  it('refuses a missing directory or a file and keeps the old binding (E18)', async () => {
    const fs = new RootProbeFs()
    const store = new FakeStorePort()
    const service = new WorkspaceService({ fs, store, clock: new FakeClock() })
    fs.seedDir('/tmp/old')
    await service.bind('/tmp/old')

    await expect(codeOf(service.bind('/no/such/dir'))).resolves.toBe('UNPROCESSABLE_WORKSPACE_ROOT')
    await expect(codeOf(service.bind('/tmp/plain.txt'))).resolves.toBe('UNPROCESSABLE_WORKSPACE_ROOT')

    // The original binding is untouched (E18).
    await expect(service.get()).resolves.toEqual({ rootPath: '/tmp/old', name: 'old' })
  })

  it('rejects unbound tree/file/changes/diff/revert (R17)', async () => {
    const { service } = makeService()
    const state = stateWithFileChanges([])
    await expect(codeOf(service.tree({}))).resolves.toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
    await expect(codeOf(service.file('a.txt'))).resolves.toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
    await expect(codeOf(service.changes(state))).resolves.toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
    await expect(codeOf(service.diff(state, 'a.txt'))).resolves.toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
    await expect(codeOf(service.revert())).resolves.toBe('UNPROCESSABLE_WORKSPACE_UNBOUND')
  })
})

describe('paths (R16/E19)', () => {
  it('rejects absolute paths and .. segments with FORBIDDEN_PATH', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedDir(ROOT, '.')

    await expect(codeOf(service.file('/etc/hosts'))).resolves.toBe('FORBIDDEN_PATH')
    await expect(codeOf(service.file('a/../../hosts'))).resolves.toBe('FORBIDDEN_PATH')
    await expect(codeOf(service.tree({ path: '..' }))).resolves.toBe('FORBIDDEN_PATH')
    await expect(codeOf(service.diff(stateWithFileChanges([]), 'C:\\ws'))).resolves.toBe('FORBIDDEN_PATH')
  })

  it('rejects an escaping relative path with FORBIDDEN_PATH (E19)', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedDir(ROOT, '.')

    await expect(codeOf(service.file('../../etc/hosts'))).resolves.toBe('FORBIDDEN_PATH')
  })
})

describe('tree', () => {
  it('lists one lazy level: file sizes, dir child counts, pagination', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedFile(ROOT, 'b.txt', '12345')
    fs.seedFile(ROOT, 'a.txt', 'x')
    fs.seedFile(ROOT, 'src/one.ts', '1')
    fs.seedFile(ROOT, 'src/two.ts', '2')

    const first = await service.tree({ limit: 2 })
    expect(first.items).toEqual([
      { name: 'a.txt', path: 'a.txt', kind: 'file', sizeBytes: 1 },
      { name: 'b.txt', path: 'b.txt', kind: 'file', sizeBytes: 5 },
    ])
    expect(first.nextCursor).toBe('b.txt')

    const second = await service.tree({ limit: 2, ...(first.nextCursor !== null ? { cursor: first.nextCursor } : {}) })
    expect(second.items).toEqual([{ name: 'src', path: 'src', kind: 'dir', childCount: 2 }])
    expect(second.nextCursor).toBeNull()

    const deep = await service.tree({ path: 'src' })
    expect(deep.items.map((node) => node.path)).toEqual(['src/one.ts', 'src/two.ts'])

    await expect(codeOf(service.tree({ path: 'missing' }))).resolves.toBe('FILE_NOT_FOUND')
  })
})

describe('file preview', () => {
  it('returns text with content and the truncation marker', async () => {
    const { fs, service } = makeService(ROOT)
    // One byte over the 512 KiB inline budget → cut at the budget.
    fs.seedFile(ROOT, 'big.txt', `${'x'.repeat(512 * 1024 + 1)}\n`)

    const file = await service.file('big.txt')
    expect(file.kind).toBe('text')
    expect(file.truncated).toBe(true)
    expect((file.content ?? '').length).toBe(512 * 1024)
    expect(file.sizeBytes).toBe(512 * 1024 + 2)
  })

  it('returns an image inline as base64 and other binaries as binary', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedFile(ROOT, 'logo.png', 'png-bytes', { binary: true })
    fs.seedFile(ROOT, 'data.bin', '\0bytes', { binary: true })

    const image = await service.file('logo.png')
    expect(image.kind).toBe('image')
    expect(image.mediaType).toBe('image/png')
    expect(image.contentBase64).toBe(Buffer.from('png-bytes', 'utf-8').toString('base64'))
    expect(image.truncated).toBe(false)

    const binary = await service.file('data.bin')
    expect(binary).toEqual({
      path: 'data.bin',
      kind: 'binary',
      sizeBytes: Buffer.from('\0bytes', 'utf-8').byteLength,
      truncated: false,
    })
  })

  it('marks an oversized image as too-large without a base64 body', async () => {
    const { fs, service } = makeService(ROOT)
    const big = 'z'.repeat(5_242_881)
    fs.seedFile(ROOT, 'huge.png', big, { binary: true })

    const file = await service.file('huge.png')
    expect(file).toEqual({
      path: 'huge.png',
      kind: 'too-large',
      mediaType: 'image/png',
      sizeBytes: 5_242_881,
      truncated: false,
    })
    expect(file.contentBase64).toBeUndefined()
  })

  it('reports FILE_NOT_FOUND for missing paths and directories', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedDir(ROOT, 'src')

    await expect(codeOf(service.file('missing.txt'))).resolves.toBe('FILE_NOT_FOUND')
    await expect(codeOf(service.file('src'))).resolves.toBe('FILE_NOT_FOUND')
  })
})

describe('changes and diff', () => {
  const state = stateWithFileChanges([
    { path: 'src/a.ts', kind: 'modified', additions: 12, deletions: 3 },
    { path: 'docs/b.md', kind: 'added', additions: 5, deletions: 0 },
  ])

  it('maps the folded fileChanges to FileChange items, paginated', async () => {
    const { service } = makeService(ROOT)
    const page = await service.changes(state, { limit: 1 })
    expect(page.items).toEqual([{ path: 'src/a.ts', status: 'modified', additions: 12, deletions: 3 }])
    expect(page.nextCursor).toBe('src/a.ts')

    const rest = await service.changes(state, {
      limit: 5,
      ...(page.nextCursor !== null ? { cursor: page.nextCursor } : {}),
    })
    expect(rest.items).toEqual([{ path: 'docs/b.md', status: 'added', additions: 5, deletions: 0 }])
    expect(rest.nextCursor).toBeNull()
  })

  it('builds the simplified diff: current file against an empty file', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedFile(ROOT, 'src/a.ts', 'hello\nworld')

    const diff = await service.diff(state, 'src/a.ts')
    expect(diff.path).toBe('src/a.ts')
    expect(diff.truncated).toBe(false)
    expect(diff.diff.split('\n')).toEqual([
      '--- /dev/null',
      '+++ b/src/a.ts',
      '@@ -0,0 +1,2 @@',
      '+hello',
      '+world',
    ])
  })

  it('refuses paths outside the change list and files gone from the workspace', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedDir(ROOT, '.')
    await expect(codeOf(service.diff(state, 'untouched.txt'))).resolves.toBe('FILE_NOT_FOUND')

    // Tracked as removed → no current file in the workspace → FILE_NOT_FOUND.
    const removed = stateWithFileChanges([{ path: 'src/removed.ts', kind: 'removed', additions: 0, deletions: 0 }])
    await expect(codeOf(service.diff(removed, 'src/removed.ts'))).resolves.toBe('FILE_NOT_FOUND')
  })
})

describe('revert (R18, snapshot policy open)', () => {
  it('always refuses with UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT', async () => {
    const { fs, service } = makeService(ROOT)
    fs.seedDir(ROOT, '.')
    await expect(codeOf(service.revert())).resolves.toBe('UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT')
    await expect(codeOf(service.revert('src/a.ts'))).resolves.toBe('UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT')
  })
})

// --- snapshot policy (S-15 R32–R35, card 工作区快照) -----------------------------

function makeSnapshotService(root?: string | null): {
  service: WorkspaceService
  fs: FakeFsPort
  store: FakeStorePort
  snapshots: FakeSnapshotStore
} {
  const fs = new FakeFsPort()
  const store = new FakeStorePort()
  const snapshots = new FakeSnapshotStore()
  return {
    fs,
    store,
    snapshots,
    service: new WorkspaceService({ fs, store, clock: new FakeClock(), snapshots, root }),
  }
}

const encoder = new TextEncoder()

function bytesOf(text: string): Uint8Array {
  return encoder.encode(text)
}

/** Record a tool change in a session log the way the runner emits it. */
async function trackChange(
  store: StorePort,
  sessionId: string,
  payload: { path: string; kind: 'added' | 'modified' | 'removed'; additions: number; deletions: number },
): Promise<void> {
  // A log always opens with session.created (S-04); the fold refuses without it.
  const existing = await store.read(sessionId)
  if (existing.length === 0) {
    await store.append(sessionId, { ts: '2026-12-03T07:59:59.000Z', sessionId, turnId: null, type: 'session.created', payload: { sessionId } })
  }
  await store.append(sessionId, { ts: '2026-12-03T08:00:00.000Z', sessionId, turnId: null, type: 'file.changed', payload })
}

/** The folded state of one session, the way the session service would hand it over. */
async function stateOf(store: StorePort, sessionId: string): Promise<SessionState> {
  const state = fold(await store.read(sessionId))
  state.id = sessionId
  return state
}

describe('changes and diff with snapshots (R32/R34, E29/E30)', () => {
  it('marks created files baseline:false and modified files baseline:true (E29)', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedDir(ROOT, '.')
    fs.seedFile(ROOT, 'new.txt', 'l1\nl2')
    await trackChange(store, 's_1', { path: 'new.txt', kind: 'added', additions: 2, deletions: 0 })
    fs.seedFile(ROOT, 'a.txt', 'new content')
    await snapshots.save('s_1', 'call_1', 'a.txt', bytesOf('old content'))
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 1, deletions: 1 })

    const state = await stateOf(store, 's_1')
    const page = await service.changes(state)
    expect(page.items).toEqual([
      { path: 'new.txt', status: 'added', additions: 2, deletions: 0, baseline: false },
      { path: 'a.txt', status: 'modified', additions: 1, deletions: 1, baseline: true },
    ])
  })

  it('diffs the real baseline against the current content, not an empty file (E30)', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'a.txt', 'l1\nX\nl3\nl4')
    await snapshots.save('s_1', 'call_1', 'a.txt', bytesOf('l1\nl2\nl3'))
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 2, deletions: 1 })

    const state = await stateOf(store, 's_1')
    const diff = await service.diff(state, 'a.txt')
    expect(diff.truncated).toBe(false)
    expect(diff.diff.split('\n')).toEqual([
      '--- a/a.txt',
      '+++ b/a.txt',
      '@@ -1,3 +1,4 @@',
      ' l1',
      '-l2',
      '+X',
      ' l3',
      '+l4',
    ])
  })

  it('diffs a created file against an empty baseline with the /dev/null label', async () => {
    const { fs, store, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'new.txt', 'only line')
    await trackChange(store, 's_1', { path: 'new.txt', kind: 'added', additions: 1, deletions: 0 })

    const state = await stateOf(store, 's_1')
    const diff = await service.diff(state, 'new.txt')
    expect(diff.diff.split('\n')).toEqual([
      '--- /dev/null',
      '+++ b/new.txt',
      '@@ -0,0 +1 @@',
      '+only line',
    ])
  })

  it('keeps diffing against the earliest baseline across repeated edits (R32)', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'a.txt', 'v3 final')
    // Two rounds of tool edits, each baselined pre-execution by the runner.
    await snapshots.save('s_1', 'call_1', 'a.txt', bytesOf('v1 original'))
    await snapshots.save('s_1', 'call_2', 'a.txt', bytesOf('v2 edited'))
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 3, deletions: 1 })

    const state = await stateOf(store, 's_1')
    const diff = await service.diff(state, 'a.txt')
    expect(diff.diff).toContain('-v1 original')
    expect(diff.diff).not.toContain('v2 edited')
    expect(diff.diff).toContain('+v3 final')
  })

  it('truncates an oversized diff and marks it (R34)', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'big.txt', `${'x'.repeat(300_000)}\n`)
    await snapshots.save('s_1', 'call_1', 'big.txt', bytesOf('small\n'))
    await trackChange(store, 's_1', { path: 'big.txt', kind: 'modified', additions: 1, deletions: 1 })

    const state = await stateOf(store, 's_1')
    const diff = await service.diff(state, 'big.txt')
    expect(diff.truncated).toBe(true)
    expect(diff.diff).toHaveLength(262_144)
  })
})

describe('revert with snapshots (R35, E30/E31)', () => {
  it('restores the earliest baseline and returns one file.changed frame per file', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'a.txt', 'edited\ncontent')
    await snapshots.save('s_1', 'call_1', 'a.txt', bytesOf('original\ncontent'))
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 1, deletions: 1 })

    const outcome = await service.revert()

    await expect(fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'original\ncontent' })
    expect(outcome.files).toEqual([{ path: 'a.txt', mode: 'restored', sessionId: 's_1' }])
    expect(outcome.frames).toHaveLength(1)
    const frame = outcome.frames[0]
    expect(frame?.type).toBe('file.changed')
    if (frame?.type === 'file.changed') {
      expect(frame.turnId).toBeNull()
      // Inverse of the restore step itself: baseline lines are added back.
      expect(frame.payload).toEqual({ path: 'a.txt', kind: 'modified', additions: 1, deletions: 1 })
    }
    // The session's snapshots are gone; reverting again refuses (E31).
    await expect(snapshots.list('s_1')).resolves.toEqual([])
    await expect(codeOf(service.revert())).resolves.toBe('UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT')
  })

  it('deletes files the session created and emits kind removed (E29 revert)', async () => {
    const { fs, store, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'new.txt', 'l1\nl2\nl3')
    await trackChange(store, 's_1', { path: 'new.txt', kind: 'added', additions: 3, deletions: 0 })

    const outcome = await service.revert()

    await expect(fs.stat(ROOT, 'new.txt')).resolves.toBeNull()
    expect(outcome.files).toEqual([{ path: 'new.txt', mode: 'deleted', sessionId: 's_1' }])
    const frame = outcome.frames[0]
    expect(frame?.type).toBe('file.changed')
    if (frame?.type === 'file.changed') {
      expect(frame.payload).toEqual({ path: 'new.txt', kind: 'removed', additions: 0, deletions: 3 })
    }
  })

  it('rolls back one path only when asked and keeps the other baselines revertible', async () => {
    const { fs, store, snapshots, service } = makeSnapshotService(ROOT)
    fs.seedFile(ROOT, 'a.txt', 'edited a')
    fs.seedFile(ROOT, 'b.txt', 'edited b')
    await snapshots.save('s_1', 'call_1', 'a.txt', bytesOf('base a'))
    await snapshots.save('s_1', 'call_1', 'b.txt', bytesOf('base b'))
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 1, deletions: 1 })
    await trackChange(store, 's_1', { path: 'b.txt', kind: 'modified', additions: 1, deletions: 1 })

    const outcome = await service.revert('b.txt')

    expect(outcome.files).toEqual([{ path: 'b.txt', mode: 'restored', sessionId: 's_1' }])
    await expect(fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'edited a' })
    await expect(fs.readFile(ROOT, 'b.txt')).resolves.toMatchObject({ content: 'base b' })
    // a.txt's baseline survives; reverting it still works, then everything is gone.
    const second = await service.revert('a.txt')
    expect(second.files).toEqual([{ path: 'a.txt', mode: 'restored', sessionId: 's_1' }])
    await expect(snapshots.list('s_1')).resolves.toEqual([])
  })

  it('refuses a path outside the change list with FILE_NOT_FOUND (R18)', async () => {
    const { fs, store, service } = makeSnapshotService(ROOT)
    fs.seedDir(ROOT, '.')
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'added', additions: 1, deletions: 0 })

    await expect(codeOf(service.revert('other.txt'))).resolves.toBe('FILE_NOT_FOUND')
    // Nothing was rolled back or cleared.
    await expect(fs.stat(ROOT, 'a.txt')).resolves.toBeNull()
  })

  it('leaves stale post-revert records alone instead of deleting pre-existing files', async () => {
    const { fs, store, service } = makeSnapshotService(ROOT)
    // Modified file, baseline already consumed by an earlier revert: no
    // baseline, not created by the session — revert must not delete it.
    fs.seedFile(ROOT, 'a.txt', 'pre-existing')
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 2, deletions: 2 })
    await trackChange(store, 's_1', { path: 'a.txt', kind: 'modified', additions: 1, deletions: 1 })

    await expect(codeOf(service.revert())).resolves.toBe('UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT')
    await expect(fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'pre-existing' })
  })
})
