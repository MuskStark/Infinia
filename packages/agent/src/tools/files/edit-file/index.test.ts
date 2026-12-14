import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { createEditFileTool } from './index.js'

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

const tool = createEditFileTool()

describe('edit-file', () => {
  // builtin.md 正例 1: a unique occurrence is replaced, counted from the diff.
  it('replaces a unique occurrence and counts one added and one removed line (builtin.md 正例 1)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\nconst b = 2;\n')
    const ctx = makeContext(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'a.ts', oldText: 'const a = 1;', newText: 'const a = 2;' }),
      ctx,
    )

    expect(result).toEqual({
      ok: true,
      output: {
        path: 'a.ts',
        addedLines: 1,
        removedLines: 1,
        diff: '--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n const b = 2;',
      },
    })
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 2;\nconst b = 2;\n' })
    expect(tool.target?.({ path: 'a.ts', oldText: 'x', newText: 'y', replaceAll: false })).toBe('a.ts')
    expect(tool.summarize?.((result as { output: unknown }).output)).toBe('edited a.ts (+1 −1)')
  })

  // builtin.md 语义: replaceAll replaces every occurrence.
  it('replaces every occurrence when replaceAll is set', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'rep.txt', 'x\nx\nx\n')
    const ctx = makeContext(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'rep.txt', oldText: 'x', newText: 'y', replaceAll: true }),
      ctx,
    )

    expect(result).toEqual({
      ok: true,
      output: {
        path: 'rep.txt',
        addedLines: 3,
        removedLines: 3,
        diff: expect.stringContaining('@@ -1,3 +1,3 @@'),
      },
    })
    await expect(fs.readFile(ROOT, 'rep.txt')).resolves.toMatchObject({ content: 'y\ny\ny\n' })
  })

  // builtin.md 错例 1 / R1.9 唯一匹配校验: multiple matches without replaceAll → EDIT_AMBIGUOUS.
  it('reports EDIT_AMBIGUOUS for 3 occurrences without replaceAll (builtin.md 错例 1)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'multi.txt', 'dup\ndup\ndup\n')
    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'multi.txt', oldText: 'dup', newText: 'new' }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'EDIT_AMBIGUOUS', message: expect.stringContaining('multi.txt') },
    })
  })

  // builtin.md 错例 2 / R1.9 唯一匹配校验: zero matches → EDIT_NOT_FOUND.
  it('reports EDIT_NOT_FOUND when oldText is absent (builtin.md 错例 2)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'absent.ts', 'nothing here\n')
    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'absent.ts', oldText: 'x', newText: 'y' }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'EDIT_NOT_FOUND', message: expect.stringContaining('absent.ts') },
    })
  })

  // builtin.md 错例 3: a missing file is FILE_NOT_FOUND.
  it('reports FILE_NOT_FOUND for a missing file (builtin.md 错例 3)', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'missing.ts', oldText: 'x', newText: 'y' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_FOUND', message: 'no such file: missing.ts' },
    })
  })

  // R1.9 错例 (越界路径): escaping path → PATH_OUTSIDE, file untouched.
  it('rejects an escaping path with PATH_OUTSIDE', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ path: '../out/a.ts', oldText: 'x', newText: 'y' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_OUTSIDE', message: expect.stringContaining('../out/a.ts') },
    })
  })

  // R1.9 错例 (非法入参): empty oldText is schema-invalid (builtin.md 字段表: 非空).
  it('rejects an empty oldText at the schema', () => {
    const parsed = tool.inputSchema.safeParse({ path: 'a.ts', oldText: '', newText: 'y' })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['oldText'])
  })
})
