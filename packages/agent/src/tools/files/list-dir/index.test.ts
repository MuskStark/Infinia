import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { createListDirTool } from './index.js'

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

const tool = createListDirTool()

describe('list-dir', () => {
  // builtin.md 正例 1: directories before files, both name-sorted, with childCount/sizeBytes.
  it('lists src with dirs first, files after, and the contract fields (builtin.md 正例 1)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'src/a.ts', 'a')
    fs.seedFile(ROOT, 'src/b.ts', 'bb')
    fs.seedFile(ROOT, 'src/sub/x.ts', 'x')
    fs.seedFile(ROOT, 'src/sub/y.ts', 'y')
    const ctx = makeContext(fs)

    const result = await tool.execute(tool.inputSchema.parse({ dir: 'src' }), ctx)

    expect(result).toEqual({
      ok: true,
      output: {
        dir: 'src',
        entries: [
          { name: 'sub', kind: 'dir', path: 'src/sub', childCount: 2 },
          { name: 'a.ts', kind: 'file', path: 'src/a.ts', sizeBytes: 1 },
          { name: 'b.ts', kind: 'file', path: 'src/b.ts', sizeBytes: 2 },
        ],
        truncated: false,
      },
    })
    expect(tool.target?.({ dir: 'src', depth: 1 })).toBe('src')
    expect(tool.summarize?.((result as { output: unknown }).output)).toBe('listed src (3 entries)')
  })

  // builtin.md 字段表: depth recurses and flattens with workspace-relative paths.
  it('recurses depth levels and flattens with relative paths', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'src/a.ts', 'a')
    fs.seedFile(ROOT, 'src/sub/x.ts', 'x')
    fs.seedFile(ROOT, 'src/sub/y.ts', 'y')

    const result = await tool.execute(
      tool.inputSchema.parse({ dir: 'src', depth: 2 }),
      makeContext(fs),
    )

    const output = (result as { ok: true; output: { entries: Array<{ path: string }> } }).output
    expect(output.entries.map((entry) => entry.path)).toEqual([
      'src/sub',
      'src/sub/x.ts',
      'src/sub/y.ts',
      'src/a.ts',
    ])
  })

  // builtin.md 错例 1: a missing directory is DIR_NOT_FOUND.
  it('reports DIR_NOT_FOUND for a missing directory (builtin.md 错例 1)', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ dir: 'nope' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'DIR_NOT_FOUND', message: 'no such directory: nope' },
    })
  })

  // R1.9 错例 (越界路径): escaping dir → PATH_OUTSIDE.
  it('rejects an escaping dir with PATH_OUTSIDE', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ dir: '../out' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_OUTSIDE', message: expect.stringContaining('../out') },
    })
  })

  // R1.9 错例 (非法入参): a non-string dir is schema-invalid.
  it('rejects a non-string dir at the schema', () => {
    const parsed = tool.inputSchema.safeParse({ dir: 42 })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['dir'])
  })

  // builtin.md 错误码表: a file as dir scope is PATH_NOT_A_FILE.
  it('reports PATH_NOT_A_FILE when dir points at a file', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'src/a.ts', 'a')
    const result = await tool.execute(
      tool.inputSchema.parse({ dir: 'src/a.ts' }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_NOT_A_FILE', message: expect.stringContaining('src/a.ts') },
    })
  })

  // builtin.md 输出形状: more than 1000 entries is cut to 1000 with truncated:true.
  it('caps entries at 1000 and flags truncation', async () => {
    const fs = new FakeFsPort()
    for (let i = 0; i < 1001; i += 1) fs.seedFile(ROOT, `f${i}.txt`, 'x')

    const result = await tool.execute(tool.inputSchema.parse({}), makeContext(fs))

    const output = (result as { ok: true; output: { entries: unknown[]; truncated: boolean } }).output
    expect(output.entries).toHaveLength(1000)
    expect(output.truncated).toBe(true)
  })
})
