import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import { checkReadState, createReadFileStateMap, readStateKey } from '../internal/read-state.js'
import { sha256Of } from '../internal/sha256.js'
import type { ReadFileState, ReadFileStateMap } from '../internal/read-state.js'
import type { ToolContext } from '../types.js'
import { createEditFileTool } from './edit-file/index.js'
import { createReadFileTool } from './read-file/index.js'
import { createWriteFileTool } from './write-file/index.js'

/**
 * Read-file state and the stale-edit guard (card C9, builtin.md
 * 〔2026-12-04 补〕): the model must have read a file — through the same
 * session's `readState` map — before edit-file or write-file touches it, and
 * the file must not have changed since. The examples below are the spec's
 * dated examples, one test each; tests ran red against the pre-C9 code.
 */

const ROOT = '/ws'

function makeContext(fs: FsPort, readState?: ReadFileStateMap): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(readState === undefined ? {} : { readState }),
  }
}

const readFile = createReadFileTool()
const writeFile = createWriteFileTool()
const editFile = createEditFileTool()

// --- the pure guard -----------------------------------------------------------

describe('checkReadState', () => {
  const base = { path: 'a.ts', currentSha256: 'd1', requireFullView: true }

  it('refuses a file that was never read with FILE_NOT_READ', () => {
    const refusal = checkReadState({ ...base, state: undefined })
    expect(refusal?.code).toBe('FILE_NOT_READ')
    expect(refusal?.message.startsWith('read the file with read-file before editing it')).toBe(true)
  })

  it('refuses a partial view on edit and names it in the message', () => {
    const state: ReadFileState = { sha256: 'd1', partial: true, lines: 120, readAt: 1 }
    const refusal = checkReadState({ ...base, state })
    expect(refusal?.code).toBe('FILE_NOT_READ')
    expect(refusal?.message).toContain('partial')
  })

  it('lets write-file proceed on a matching partial view (partial blocks edit only)', () => {
    const state: ReadFileState = { sha256: 'd1', partial: true, lines: 120, readAt: 1 }
    expect(checkReadState({ ...base, state, requireFullView: false })).toBeUndefined()
  })

  it('refuses a stale file with FILE_STALE', () => {
    const state: ReadFileState = { sha256: 'old', partial: false, lines: 120, readAt: 1 }
    const refusal = checkReadState({ ...base, state })
    expect(refusal?.code).toBe('FILE_STALE')
    expect(refusal?.message.startsWith('the file changed on disk since it was read; read it again')).toBe(true)
  })

  it('passes a full, matching view', () => {
    const state: ReadFileState = { sha256: 'd1', partial: false, lines: 120, readAt: 1 }
    expect(checkReadState({ ...base, state })).toBeUndefined()
  })
})

// --- the per-session map ------------------------------------------------------

describe('read-file state map', () => {
  it('stamps readAt from the injected clock and keeps one entry per file', () => {
    let tick = 0
    const map = createReadFileStateMap(() => 1000 + (tick += 1))
    const key = readStateKey(ROOT, 'a.ts')
    map.record(key, { sha256: 'd1', partial: false, lines: 2 })
    map.record(key, { sha256: 'd2', partial: false, lines: 3 })
    const only = map.get(key)
    expect(only).toEqual({ sha256: 'd2', partial: false, lines: 3, readAt: 1002 })
    expect(map.get(readStateKey(ROOT, 'b.ts'))).toBeUndefined()
  })

  it('keys by root-scoped path so granted roots cannot collide', () => {
    const map = createReadFileStateMap()
    map.record(readStateKey('/ws', 'a.ts'), { sha256: 'ws', partial: false, lines: 1 })
    map.record(readStateKey('/other', 'a.ts'), { sha256: 'other', partial: false, lines: 1 })
    expect(map.get(readStateKey('/ws', 'a.ts'))?.sha256).toBe('ws')
    expect(map.get(readStateKey('/other', 'a.ts'))?.sha256).toBe('other')
  })
})

// --- the tool-level guard matrix (builtin.md 〔2026-12-04 补〕 examples) --------

describe('stale-edit guard across the file tools', () => {
  it('refuses an edit before any read with FILE_NOT_READ (错例：未读先改)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\nconst b = 2;\n')
    const result = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' }), makeContext(fs, createReadFileStateMap()))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_READ', message: 'read the file with read-file before editing it: a.ts' },
    })
    // The refused call left the file untouched.
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 1;\nconst b = 2;\n' })
  })

  it('allows an edit after a full read (正例：先读后改)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\nconst b = 2;\n')
    const state = createReadFileStateMap()
    const ctx = makeContext(fs, state)

    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts' }), ctx)
    const result = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' }), ctx)

    expect(result.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\nconst b = 2;\n' })
  })

  it('refuses an edit when the file changed on disk since the read (错例：读后被外部改)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const ctx = makeContext(fs, createReadFileStateMap())
    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts' }), ctx)

    // An external writer (the user, a formatter) changes the file between the
    // read and the edit — through the same port, bypassing the tools.
    await fs.writeFile(ROOT, 'a.ts', 'const a = 0; // formatted\n')
    const result = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' }), ctx)

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_STALE', message: 'the file changed on disk since it was read; read it again: a.ts' },
    })
  })

  it('refuses an edit after a windowed read with FILE_NOT_READ naming the partial view (错例：只读了片段)', async () => {
    const fs = new FakeFsPort()
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`)
    fs.seedFile(ROOT, 'big.ts', `${lines.join('\n')}\n`)
    const ctx = makeContext(fs, createReadFileStateMap())

    await readFile.execute(readFile.inputSchema.parse({ path: 'big.ts', offsetLine: 3, lineCount: 2 }), ctx)
    const result = await editFile.execute(editFile.inputSchema.parse({ path: 'big.ts', oldText: 'line 3', newText: 'LINE 3' }), ctx)

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_READ', message: expect.stringContaining('partial') },
    })
  })

  it('refuses an overwrite of an unread existing file with FILE_NOT_READ (错例：未读先写)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'note.md', '# keep me\n')
    const result = await writeFile.execute(writeFile.inputSchema.parse({ path: 'note.md', content: '# gone\n' }), makeContext(fs, createReadFileStateMap()))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_READ', message: 'read the file with read-file before editing it: note.md' },
    })
    await expect(fs.readFile(ROOT, 'note.md')).resolves.toMatchObject({ content: '# keep me\n' })
  })

  it('allows writing a new file without any read (正例：新建无需先读)', async () => {
    const fs = new FakeFsPort()
    const state = createReadFileStateMap()
    const result = await writeFile.execute(writeFile.inputSchema.parse({ path: 'docs/new.md', content: '# hi\n' }), makeContext(fs, state))

    expect(result.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'docs/new.md')).resolves.toMatchObject({ content: '# hi\n' })
    // The write itself recorded the full view it produced.
    expect(state.get(readStateKey(ROOT, 'docs/new.md'))).toMatchObject({ sha256: sha256Of('# hi\n'), partial: false })
  })

  it('allows two edits in a row — the first edit refreshed the state (正例：连续编辑)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const ctx = makeContext(fs, createReadFileStateMap())
    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts' }), ctx)

    const first = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' }), ctx)
    expect(first.ok).toBe(true)
    const second = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 2;', newText: 'const a = 3;' }), ctx)
    expect(second.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 3;\n' })
  })

  it('refuses an overwrite when the file changed since a partial read (写也查陈旧)', async () => {
    const fs = new FakeFsPort()
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`)
    fs.seedFile(ROOT, 'big.ts', `${lines.join('\n')}\n`)
    const ctx = makeContext(fs, createReadFileStateMap())
    await readFile.execute(readFile.inputSchema.parse({ path: 'big.ts', offsetLine: 3, lineCount: 2 }), ctx)

    await fs.writeFile(ROOT, 'big.ts', 'rewritten externally\n')
    const result = await writeFile.execute(writeFile.inputSchema.parse({ path: 'big.ts', content: 'mine\n' }), ctx)

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_STALE', message: 'the file changed on disk since it was read; read it again: big.ts' },
    })
  })

  it('records nothing when read-file fails on a missing file (错例：读不存在的文件)', async () => {
    const fs = new FakeFsPort()
    const state = createReadFileStateMap()
    const ctx = makeContext(fs, state)

    const result = await readFile.execute(readFile.inputSchema.parse({ path: 'missing.txt' }), ctx)
    expect(result.ok).toBe(false)
    expect(state.get(readStateKey(ROOT, 'missing.txt'))).toBeUndefined()
  })

  it('records the full-content hash even for a windowed read (片段读也记全文哈希)', async () => {
    const fs = new FakeFsPort()
    const lines = Array.from({ length: 4 }, (_, i) => `line ${i + 1}`)
    fs.seedFile(ROOT, 'a.ts', `${lines.join('\n')}\n`)
    const state = createReadFileStateMap()
    const ctx = makeContext(fs, state)

    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts', offsetLine: 2, lineCount: 1 }), ctx)
    const recorded = state.get(readStateKey(ROOT, 'a.ts'))
    expect(recorded?.partial).toBe(true)
    expect(recorded?.sha256).toBe(sha256Of(lines.join('\n') + '\n'))
    expect(recorded?.lines).toBe(4)
    expect(recorded?.mtimeMs).toBeTypeOf('number')
  })

  it('refreshes the recorded state on a full read so an externally rewritten file reads clean again', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'before\n')
    const ctx = makeContext(fs, createReadFileStateMap())
    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts' }), ctx)

    await fs.writeFile(ROOT, 'a.ts', 'after external edit\n')
    const stale = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'x', newText: 'y' }), ctx)
    expect(stale).toEqual({
      ok: false,
      error: { code: 'FILE_STALE', message: expect.stringContaining('a.ts') },
    })

    await readFile.execute(readFile.inputSchema.parse({ path: 'a.ts' }), ctx)
    const result = await editFile.execute(editFile.inputSchema.parse({ path: 'a.ts', oldText: 'external edit', newText: 'model edit' }), ctx)
    expect(result.ok).toBe(true)
  })
})
