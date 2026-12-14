import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../types.js'
import { applyPatchHunks, createApplyPatchTool, PatchError, parsePatch } from './index.js'

/**
 * Parser tests for apply-patch (card R2.12, specs/tools/builtin.md
 * §apply-patch 补丁语法〔2026-12-03 补〕). Table-driven, ≥15 cases per the
 * plan's acceptance line: every grammar rule above maps to one row here.
 */

interface ParseCase {
  name: string
  patch: string
  /** Expected parse result; set for success rows. */
  files?: unknown
  /** Expected error code; set for error rows. */
  error?: string
}

const BEGIN = '*** Begin Patch'
const END = '*** End Patch'

const cases: ParseCase[] = [
  // --- success rows ---------------------------------------------------------
  {
    name: 'add file with two content lines',
    patch: `${BEGIN}\n*** Add File: n.md\n+# hi\n+second\n${END}`,
    files: [
      {
        path: 'n.md',
        op: 'add',
        hunks: [{ oldLines: [], newLines: ['# hi', 'second'] }],
      },
    ],
  },
  {
    name: 'add file with no content lines (empty file)',
    patch: `${BEGIN}\n*** Add File: empty.txt\n${END}`,
    files: [{ path: 'empty.txt', op: 'add', hunks: [{ oldLines: [], newLines: [] }] }],
  },
  {
    name: 'update with one mixed hunk',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = 4;\n*** End Patch`,
    files: [
      {
        path: 'a.ts',
        op: 'update',
        hunks: [
          {
            oldLines: ['const a = 1;', 'const b = 2;'],
            newLines: ['const a = 1;', 'const b = 3;', 'const c = 4;'],
          },
        ],
      },
    ],
  },
  {
    name: 'hunk header hint text is ignored',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@ fn main() {\n-old\n+new\n*** End Patch`,
    files: [{ path: 'a.ts', op: 'update', hunks: [{ oldLines: ['old'], newLines: ['new'] }] }],
  },
  {
    name: 'two hunks in one file section',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-one\n+uno\n@@\n-two\n+dos\n*** End Patch`,
    files: [
      {
        path: 'a.ts',
        op: 'update',
        hunks: [
          { oldLines: ['one'], newLines: ['uno'] },
          { oldLines: ['two'], newLines: ['dos'] },
        ],
      },
    ],
  },
  {
    name: 'multi-file patch: add, update and delete',
    patch: `${BEGIN}\n*** Add File: n.md\n+hi\n*** Update File: a.ts\n@@\n-x\n+y\n*** Delete File: old.txt\n${END}`,
    files: [
      { path: 'n.md', op: 'add', hunks: [{ oldLines: [], newLines: ['hi'] }] },
      { path: 'a.ts', op: 'update', hunks: [{ oldLines: ['x'], newLines: ['y'] }] },
      { path: 'old.txt', op: 'delete', hunks: [] },
    ],
  },
  {
    name: 'pure-addition hunk has an empty match block',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n+appended\n*** End Patch`,
    files: [{ path: 'a.ts', op: 'update', hunks: [{ oldLines: [], newLines: ['appended'] }] }],
  },
  {
    name: 'context-only tail keeps new lines equal to context',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-removed\n keep\n*** End Patch`,
    files: [{ path: 'a.ts', op: 'update', hunks: [{ oldLines: ['removed', 'keep'], newLines: ['keep'] }] }],
  },
  {
    name: 'empty hunk body line reads as an empty context line',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-above\n\n-below\n*** End Patch`,
    files: [
      {
        path: 'a.ts',
        op: 'update',
        hunks: [{ oldLines: ['above', '', 'below'], newLines: [''] }],
      },
    ],
  },
  {
    name: 'update section with zero hunks',
    patch: `${BEGIN}\n*** Update File: a.ts\n*** End Patch`,
    files: [{ path: 'a.ts', op: 'update', hunks: [] }],
  },
  {
    name: 'delete file section carries no body',
    patch: `${BEGIN}\n*** Delete File: gone.log\n${END}`,
    files: [{ path: 'gone.log', op: 'delete', hunks: [] }],
  },

  // --- error rows -----------------------------------------------------------
  {
    name: 'empty patch (Begin directly followed by End)',
    patch: `${BEGIN}\n${END}`,
    error: 'PATCH_EMPTY',
  },
  {
    name: 'patch of blank lines only',
    patch: `${BEGIN}\n   \n\t\n${END}`,
    error: 'PATCH_EMPTY',
  },
  {
    name: 'missing Begin header',
    patch: `*** Add File: n.md\n+hi\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'unclosed patch (End missing)',
    patch: `${BEGIN}\n*** Add File: n.md\n+hi\n`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'content after End Patch',
    patch: `${BEGIN}\n*** Add File: n.md\n+hi\n${END}\n+stray\n`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'hunk line before any file header',
    patch: `${BEGIN}\n-x\n*** End Patch`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'unknown section header',
    patch: `${BEGIN}\n*** Rename File: a.ts\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'non-plus line inside an Add File body',
    patch: `${BEGIN}\n*** Add File: n.md\n+hi\nplain\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'Delete File section with a body line',
    patch: `${BEGIN}\n*** Delete File: old.txt\n+keep?\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'hunk without any minus or plus line',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n just context\n*** End Patch`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'illegal line prefix inside a hunk',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-ok\nx bad\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'same path twice in one patch',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-x\n+y\n*** Delete File: a.ts\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'absolute path',
    patch: `${BEGIN}\n*** Add File: /etc/hosts\n+x\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'path with a .. segment',
    patch: `${BEGIN}\n*** Update File: ../escape.ts\n@@\n-x\n+y\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'path with a backslash',
    patch: `${BEGIN}\n*** Add File: a\\b.ts\n+x\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'missing path after the section header',
    patch: `${BEGIN}\n*** Add File:\n+x\n${END}`,
    error: 'PATCH_INVALID',
  },
  {
    name: 'no-newline-at-eof marker is unsupported',
    patch: `${BEGIN}\n*** Update File: a.ts\n@@\n-x\n+y\n\\ No newline at end of file\n${END}`,
    error: 'PATCH_INVALID',
  },
]

describe('parsePatch (builtin.md §apply-patch 补丁语法〔2026-12-03 补〕)', () => {
  it.each(cases)('$name', (testCase) => {
    if (testCase.error !== undefined) {
      let caught: unknown
      try {
        parsePatch(testCase.patch)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(PatchError)
      expect((caught as PatchError).code).toBe(testCase.error)
      return
    }
    expect(parsePatch(testCase.patch)).toEqual({ files: testCase.files })
  })

  // builtin.md: PATCH_INVALID messages carry the 1-based line number.
  it('reports the 1-based line of the offending line', () => {
    // Line 4 is `x bad` (1=Begin, 2=header, 3=@@, 4=offender).
    try {
      parsePatch(`${BEGIN}\n*** Update File: a.ts\n@@\nx bad\n${END}`)
      expect.unreachable('parsePatch must throw')
    } catch (error) {
      expect(error).toBeInstanceOf(PatchError)
      expect((error as PatchError).line).toBe(4)
    }
  })
})

// --- apply-patch tool (builtin.md §apply-patch 应用语义〔2026-12-03 补〕) ----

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

const tool = createApplyPatchTool()

describe('apply-patch tool', () => {
  // builtin.md 正例 1: add n.md and update a.ts in one atomic call.
  it('adds and updates files in one call and emits per-file plus total diffs', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'const a = 1;\nconst b = 2;\n')
    const patch = [
      '*** Begin Patch',
      '*** Add File: n.md',
      '+# hi',
      '*** Update File: a.ts',
      '@@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '*** End Patch',
    ].join('\n')

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result.ok).toBe(true)
    const output = (result as { ok: true; output: { files: unknown[]; addedLines: number; removedLines: number; diff: string } }).output
    expect(output.files).toEqual([
      { path: 'n.md', status: 'added', addedLines: 1, removedLines: 0, diff: expect.stringContaining('+# hi') },
      { path: 'a.ts', status: 'modified', addedLines: 1, removedLines: 1, diff: expect.stringContaining('-const b = 2;') },
    ])
    expect(output.addedLines).toBe(2)
    expect(output.removedLines).toBe(1)
    expect(output.diff).toContain('+++ b/n.md')
    expect(output.diff).toContain('+++ b/a.ts')
    await expect(fs.readFile(ROOT, 'n.md')).resolves.toMatchObject({ content: '# hi\n' })
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'const a = 1;\nconst b = 3;\n' })
    expect(tool.target?.({ patch })).toBe('patch')
    expect(tool.summarize?.(output)).toBe('applied patch (+2 −1, 2 files)')
    expect(tool.targets?.({ patch })).toEqual(['n.md', 'a.ts'])
  })

  // builtin.md 语义: delete removes the file; diff is all-minus.
  it('deletes a file', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'old.txt', 'gone\n')
    const patch = '*** Begin Patch\n*** Delete File: old.txt\n*** End Patch'

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result.ok).toBe(true)
    const output = (result as { ok: true; output: { files: { status: string; removedLines: number }[] } }).output
    expect(output.files[0]).toMatchObject({ path: 'old.txt', status: 'removed' })
    expect(output.files[0]?.removedLines).toBe(1)
    await expect(fs.readFile(ROOT, 'old.txt')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  // builtin.md 语义: the whole patch is atomic — one bad file writes nothing.
  it('writes nothing when a later file section fails to match (atomicity)', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.ts', 'alpha\n')
    fs.seedFile(ROOT, 'b.ts', 'different\n')
    const patch = [
      '*** Begin Patch',
      '*** Update File: a.ts',
      '@@',
      '-alpha',
      '+beta',
      '*** Update File: b.ts',
      '@@',
      '-not-there',
      '+x',
      '*** End Patch',
    ].join('\n')

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATCH_CONFLICT', message: expect.stringContaining('b.ts') },
    })
    await expect(fs.readFile(ROOT, 'a.ts')).resolves.toMatchObject({ content: 'alpha\n' })
    await expect(fs.readFile(ROOT, 'b.ts')).resolves.toMatchObject({ content: 'different\n' })
  })

  // builtin.md 错误码表: FILE_ALREADY_EXISTS / FILE_NOT_FOUND / PATCH_EMPTY.
  it('reports FILE_ALREADY_EXISTS when Add targets an existing path', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'exists.txt', 'x\n')
    const patch = '*** Begin Patch\n*** Add File: exists.txt\n+x\n*** End Patch'

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_ALREADY_EXISTS', message: expect.stringContaining('exists.txt') },
    })
  })

  it('reports FILE_NOT_FOUND when Update targets a missing file', async () => {
    const fs = new FakeFsPort()
    const patch = '*** Begin Patch\n*** Update File: missing.ts\n@@\n-x\n+y\n*** End Patch'

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result).toEqual({
      ok: false,
      error: { code: 'FILE_NOT_FOUND', message: expect.stringContaining('missing.ts') },
    })
  })

  it('reports PATCH_EMPTY for a section-less patch', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ patch: '*** Begin Patch\n*** End Patch' }),
      makeContext(new FakeFsPort()),
    )
    expect(result).toEqual({ ok: false, error: { code: 'PATCH_EMPTY', message: expect.any(String) } })
  })

  // builtin.md targets(): a parse-failing patch declares nothing to baseline
  // (execute reports the PATCH_INVALID; the PATH_OUTSIDE guard stays as
  // defense-in-depth for symlink escapes the in-memory fake cannot model).
  it('returns no snapshot targets when the patch fails to parse', () => {
    const patch = '*** Begin Patch\n*** Add File: escapes/../outside.txt\n+x\n*** End Patch'
    expect(tool.targets?.({ patch })).toEqual([])
  })

  it('propagates PATCH_INVALID with the parse message', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ patch: '*** Begin Patch\n*** Add File: n.md\n+hi\n' }),
      makeContext(new FakeFsPort()),
    )
    expect(result).toEqual({
      ok: false,
      error: { code: 'PATCH_INVALID', message: expect.stringContaining('*** End Patch') },
    })
  })

  // builtin.md 字段表: patch over the 1 MiB byte budget is schema-invalid.
  it('rejects an oversized patch at the schema', () => {
    const parsed = tool.inputSchema.safeParse({ patch: `*** Begin Patch\n+${'a'.repeat(1_048_600)}\n*** End Patch` })
    expect(parsed.success).toBe(false)
  })

  // Unique-match rule: two identical blocks in the tail → PATCH_CONFLICT.
  it('reports PATCH_CONFLICT when a match block occurs twice after the anchor', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'dup.ts', 'same\nsame\n')
    const patch = '*** Begin Patch\n*** Update File: dup.ts\n@@\n-same\n+other\n*** End Patch'

    const result = await tool.execute(tool.inputSchema.parse({ patch }), makeContext(fs))

    expect(result).toEqual({ ok: false, error: { code: 'PATCH_CONFLICT', message: expect.any(String) } })
  })

  // Pure helper: empty match block inserts at the anchor (spec 应用语义).
  it('inserts pure-addition hunks at the anchor position', () => {
    const lines = ['a', 'b']
    const after = [
      { oldLines: ['a'], newLines: ['a', 'first'] },
      { oldLines: [], newLines: ['second'] },
    ]
    expect(applyPatchHunks('f', lines, after)).toEqual(['a', 'first', 'second', 'b'])
  })
})

// builtin.md 读状态检查〔2026-12-04 补〕 tests live in ./read-state.test.ts
// (split off to keep this file under the 500-line rule).
