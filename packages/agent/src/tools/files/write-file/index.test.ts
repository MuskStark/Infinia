import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { createWriteFileTool } from './index.js'

const ROOT = '/ws'

function makeContext(fs: FsPort): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: ROOT,
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs, exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
  }
}

const tool = createWriteFileTool()

describe('write-file', () => {
  // builtin.md 正例 1: a new file with the exact unified diff of the contract.
  it('creates a new file and emits the contract diff verbatim (builtin.md 正例 1)', async () => {
    const fs = new FakeFsPort()
    const ctx = makeContext(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'docs/note.md', content: '# hi\n' }),
      ctx,
    )

    expect(result).toEqual({
      ok: true,
      output: {
        path: 'docs/note.md',
        addedLines: 1,
        removedLines: 0,
        diff: '--- /dev/null\n+++ b/docs/note.md\n@@ -0,0 +1 @@\n+# hi',
      },
    })
    // The port must have persisted the content (parents created by the port).
    await expect(fs.readFile(ROOT, 'docs/note.md')).resolves.toMatchObject({ content: '# hi\n' })
    expect(tool.target?.({ path: 'docs/note.md', content: '# hi\n' })).toBe('docs/note.md')
    expect(tool.summarize?.((result as { output: unknown }).output)).toBe('wrote docs/note.md (+1 lines)')
  })

  // builtin.md 语义: overwriting diffs old against new.
  it('overwrites an existing file and counts changed lines from the diff', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'old line\nkeep\n')
    const ctx = makeContext(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'a.txt', content: 'new line\nkeep\n' }),
      ctx,
    )

    expect(result).toEqual({
      ok: true,
      output: {
        path: 'a.txt',
        addedLines: 1,
        removedLines: 1,
        diff: expect.stringContaining('-old line'),
      },
    })
    const diff = (result as { ok: true; output: { diff: string } }).output.diff
    expect(diff).toContain('+new line')
    expect(diff).toContain(' keep')
    expect(diff.startsWith('--- a/a.txt\n+++ b/a.txt')).toBe(true)
    await expect(fs.readFile(ROOT, 'a.txt')).resolves.toMatchObject({ content: 'new line\nkeep\n' })
  })

  // R1.9 错例 (越界路径): escaping path → PATH_OUTSIDE, nothing written.
  it('rejects an escaping path with PATH_OUTSIDE and writes nothing', async () => {
    const fs = new FakeFsPort()
    const result = await tool.execute(
      tool.inputSchema.parse({ path: '../escape.txt', content: 'x' }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_OUTSIDE', message: expect.stringContaining('../escape.txt') },
    })
    await expect(fs.readFile(ROOT, 'escape.txt')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  // R1.9 错例 (非法入参 / builtin.md 错例): content over the 1 MiB byte budget is schema-invalid.
  it('rejects content above the 1 MiB byte budget at the schema (builtin.md 错例)', () => {
    const parsed = tool.inputSchema.safeParse({ path: 'a/b/c.txt', content: 'a'.repeat(1_048_577) })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['content'])
  })

  // builtin.md 错误码表: writing over a directory is PATH_NOT_A_FILE.
  it('reports PATH_NOT_A_FILE when the target path is a directory', async () => {
    const fs = new FakeFsPort()
    fs.seedDir(ROOT, 'src')
    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'src', content: 'x' }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_NOT_A_FILE', message: expect.stringContaining('src') },
    })
  })
})
