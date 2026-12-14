import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { createReadFileTool } from './index.js'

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

const tool = createReadFileTool()

describe('read-file', () => {
  // builtin.md 正例 1 / S-02 E3: a full read of a 120-line file.
  it('reads a 120-line file wholly and reports no truncation (builtin.md 正例 1)', async () => {
    const fs = new FakeFsPort()
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`)
    fs.seedFile(ROOT, 'src/a.ts', `${lines.join('\n')}\n`)
    const ctx = makeContext(fs)

    const result = await tool.execute(tool.inputSchema.parse({ path: 'src/a.ts' }), ctx)

    expect(result).toEqual({
      ok: true,
      output: {
        kind: 'text',
        path: 'src/a.ts',
        content: lines.join('\n'),
        offsetLine: 1,
        totalLines: 120,
        truncated: false,
      },
    })
    expect(tool.target?.({ path: 'src/a.ts', offsetLine: 1, lineCount: 2000 })).toBe('src/a.ts')
    expect(tool.summarize?.((result as { output: unknown }).output)).toBe('read src/a.ts (120 lines)')
  })

  // builtin.md 正例 2: an image file returns the image shape with the real
  // bytes, base64-encoded through `FsPort.readBytes` (plan §9.4 todo 1).
  it('returns the image shape for a binary .png (builtin.md 正例 2)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'logo.png', 'png-bytes', { binary: true })
    const ctx = makeContext(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'logo.png', offsetLine: 1, lineCount: 2000 }),
      ctx,
    )

    expect(result).toEqual({
      ok: true,
      output: {
        kind: 'image',
        path: 'logo.png',
        mediaType: 'image/png',
        contentBase64: Buffer.from('png-bytes', 'utf-8').toString('base64'),
      },
    })
  })

  // builtin.md field table: offset/lineCount window with the truncation marker.
  it('reads a line range and flags content after the window', async () => {
    const fs = new FakeFsPort()
    const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`)
    fs.seedFile(ROOT, 'src/a.ts', `${lines.join('\n')}\n`)

    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'src/a.ts', offsetLine: 3, lineCount: 2 }),
      makeContext(fs),
    )

    expect(result).toEqual({
      ok: true,
      output: {
        kind: 'text',
        path: 'src/a.ts',
        content: 'line 3\nline 4',
        offsetLine: 3,
        totalLines: 120,
        truncated: true,
      },
    })
  })

  // builtin.md 错例 1: escaping path → PATH_OUTSIDE with the path in the message.
  it('rejects a path outside the workspace with PATH_OUTSIDE (builtin.md 错例 1)', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ path: '../etc/hosts' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_OUTSIDE', message: expect.stringContaining('../etc/hosts') },
    })
  })

  // builtin.md 错例 2: offsetLine 0 is INVALID_INPUT (runner maps schema failure, S-02 R4).
  it('rejects offsetLine below 1 at the schema (builtin.md 错例 2)', () => {
    const parsed = tool.inputSchema.safeParse({ path: 'src', offsetLine: 0 })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['offsetLine'])
  })

  // builtin.md 错误码表: a directory path is PATH_NOT_A_FILE; binary non-image is UNSUPPORTED_BINARY.
  it('reports PATH_NOT_A_FILE for a directory and UNSUPPORTED_BINARY for other binaries', async () => {
    const fs = new FakeFsPort()
    fs.seedDir(ROOT, 'src')
    fs.seedFile(ROOT, 'data.bin', '\0bytes', { binary: true })
    const ctx = makeContext(fs)

    const dirResult = await tool.execute(tool.inputSchema.parse({ path: 'src' }), ctx)
    expect(dirResult).toEqual({
      ok: false,
      error: { code: 'PATH_NOT_A_FILE', message: expect.stringContaining('src') },
    })

    const binResult = await tool.execute(tool.inputSchema.parse({ path: 'data.bin' }), ctx)
    expect(binResult).toEqual({
      ok: false,
      error: { code: 'UNSUPPORTED_BINARY', message: expect.stringContaining('data.bin') },
    })
  })

  // builtin.md 错误码表 / S-02 E11: missing file → FILE_NOT_FOUND with the path.
  it('reports FILE_NOT_FOUND for a missing file', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ path: 'missing.txt' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_FOUND', message: 'no such file: missing.txt' },
    })
  })
})
