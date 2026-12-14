import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import { createReadFileStateMap, readStateKey } from '../internal/read-state.js'
import type { ReadFileStateMap } from '../internal/read-state.js'
import { sha256Of } from '../internal/sha256.js'
import type { ToolContext } from '../types.js'
import { createApplyPatchTool } from './index.js'

/**
 * apply-patch read-state guard (specs/tools/builtin.md §apply-patch 读状态检查
 * 〔2026-12-04 补〕, card C9 guard reused): with a session read-state map
 * wired, every Update/Delete target passes the same stale-edit guard as
 * edit-file (`FILE_NOT_READ` / `FILE_STALE`, phase-1 duty — one refused file
 * writes nothing), and a successful patch refreshes the entries of its
 * Add/Update targets. Split off `index.test.ts` for the 500-line rule.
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

const tool = createApplyPatchTool()

const UPDATE_PATCH = [
  '*** Begin Patch',
  '*** Update File: a.ts',
  '@@',
  '-const a = 1;',
  '+const a = 2;',
  '*** End Patch',
].join('\n')

describe('apply-patch read-state guard (builtin.md〔2026-12-04 补〕)', () => {
  it('refuses an unread Update target with FILE_NOT_READ and writes nothing', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const readState = createReadFileStateMap()

    const result = await tool.execute(tool.inputSchema.parse({ patch: UPDATE_PATCH }), makeContext(fs, readState))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_READ', message: expect.stringContaining('a.ts') },
    })
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 1;\n' })
  })

  it('refuses a stale Update target with FILE_STALE', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const readState = createReadFileStateMap()
    readState.record(readStateKey(ROOT, 'a.ts'), { sha256: sha256Of('const a = 1;\n'), partial: false, lines: 1 })
    await fs.writeFile(ROOT, 'a.ts', 'const a = 0; // externally formatted\n')

    const result = await tool.execute(tool.inputSchema.parse({ patch: UPDATE_PATCH }), makeContext(fs, readState))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_STALE', message: expect.stringContaining('a.ts') },
    })
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 0; // externally formatted\n' })
  })

  it('lets a read-then-patch sequence through and refreshes the entry', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const readState = createReadFileStateMap()
    readState.record(readStateKey(ROOT, 'a.ts'), { sha256: sha256Of('const a = 1;\n'), partial: false, lines: 1 })

    const result = await tool.execute(tool.inputSchema.parse({ patch: UPDATE_PATCH }), makeContext(fs, readState))

    expect(result.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\n' })
    // The patch's own result becomes the new read state: a follow-up patch
    // on the same file needs no re-read.
    expect(readState.get(readStateKey(ROOT, 'a.ts'))).toMatchObject({ sha256: sha256Of('const a = 2;\n'), partial: false })
    const followUp = [
      '*** Begin Patch',
      '*** Update File: a.ts',
      '@@',
      '-const a = 2;',
      '+const a = 3;',
      '*** End Patch',
    ].join('\n')
    const second = await tool.execute(tool.inputSchema.parse({ patch: followUp }), makeContext(fs, readState))
    expect(second.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 3;\n' })
  })

  it('guards every Delete target too, and Add stays exempt', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'old.txt', 'gone\n')
    const readState = createReadFileStateMap()
    const patch = '*** Begin Patch\n*** Delete File: old.txt\n*** End Patch'

    const refused = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs, readState))
    expect(refused).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_READ', message: expect.stringContaining('old.txt') },
    })
    await expect(fs.readFile(ROOT, 'old.txt')).resolves.toMatchObject({ content: 'gone\n' })

    // Add creates a new file: no read required, and it records fresh state.
    const added = await tool.execute(
      tool.inputSchema.parse({ patch: '*** Begin Patch\n*** Add File: n.md\n+# hi\n*** End Patch' }),
      makeContext(fs, readState),
    )
    expect(added.ok).toBe(true)
    expect(readState.get(readStateKey(ROOT, 'n.md'))).toMatchObject({ sha256: sha256Of('# hi\n'), partial: false })
  })

  it('keeps the pre-guard behavior when no read-state map is wired', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\n')
    const result = await tool.execute(tool.inputSchema.parse({ patch: UPDATE_PATCH }), makeContext(fs))
    expect(result.ok).toBe(true)
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\n' })
  })
})
