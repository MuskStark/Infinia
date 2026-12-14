import { describe, expect, it } from 'vitest'

import { FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FsPort } from '@infinia/v2-protocol'

import type { ToolContext } from '../../types.js'
import { createSearchTool, lineMatches } from './index.js'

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

function seedTodoWorkspace(fs: FakeFsPort): void {
  const aLines = ['one', 'two', '// TODO: fix', 'four', 'five', 'six', 'seven', 'eight', '// TODO: later']
  fs.seedFile(ROOT, 'a.ts', `${aLines.join('\n')}\n`)
  fs.seedFile(ROOT, 'b.ts', '// TODO: first\n')
  fs.seedFile(ROOT, 'c.md', 'no hits here\n')
}

const tool = createSearchTool()

describe('search', () => {
  // builtin.md 正例 1: sorted by path then line, snippet is the original line.
  it('finds hits across files sorted by path then line (builtin.md 正例 1)', async () => {
    const fs = new FakeFsPort()
    seedTodoWorkspace(fs)

    const result = await tool.execute(tool.inputSchema.parse({ query: 'TODO' }), makeContext(fs))

    expect(result).toEqual({
      ok: true,
      output: {
        query: 'TODO',
        matches: [
          { path: 'a.ts', line: 3, snippet: '// TODO: fix' },
          { path: 'a.ts', line: 9, snippet: '// TODO: later' },
          { path: 'b.ts', line: 1, snippet: '// TODO: first' },
        ],
        truncated: false,
      },
    })
    expect(tool.target?.({ query: 'TODO', maxResults: 100 })).toBe('TODO')
    expect(tool.summarize?.((result as { output: unknown }).output)).toBe('searched "TODO" (3 matches)')
  })

  // builtin.md 语义: hits past maxResults are cut and flagged.
  it('cuts hits to maxResults and flags truncation', async () => {
    const fs = new FakeFsPort()
    seedTodoWorkspace(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ query: 'TODO', maxResults: 2 }),
      makeContext(fs),
    )

    const output = (result as { ok: true; output: { matches: unknown[]; truncated: boolean } }).output
    expect(output.matches).toHaveLength(2)
    expect(output.truncated).toBe(true)
  })

  // builtin.md 字段表: glob filters by filename.
  it('filters files by glob and is case-insensitive by default', async () => {
    const fs = new FakeFsPort()
    seedTodoWorkspace(fs)

    const result = await tool.execute(
      tool.inputSchema.parse({ query: 'todo', glob: '*.ts' }),
      makeContext(fs),
    )

    const output = (result as { ok: true; output: { matches: Array<{ path: string }> } }).output
    expect(output.matches.map((match) => match.path)).toEqual(['a.ts', 'a.ts', 'b.ts'])
  })

  // builtin.md 输出形状: snippets over 240 characters clip to 239 + '…'.
  it('clips long snippets to 239 characters plus the ellipsis marker', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'long.txt', `${'x'.repeat(300)} TODO\n`)

    const result = await tool.execute(
      tool.inputSchema.parse({ query: 'todo' }),
      makeContext(fs),
    )

    const output = (result as { ok: true; output: { matches: Array<{ snippet: string }> } }).output
    expect(output.matches[0]?.snippet).toBe(`${'x'.repeat(239)}…`)
  })

  // builtin.md 错例 1: empty query / zero maxResults is schema-invalid.
  it('rejects an empty query and maxResults 0 at the schema (builtin.md 错例 1)', () => {
    const parsed = tool.inputSchema.safeParse({ query: '', maxResults: 0 })
    expect(parsed.success).toBe(false)
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['query'])
  })

  // builtin.md 错例 2: an escaping scope is PATH_OUTSIDE.
  it('rejects an escaping scope with PATH_OUTSIDE (builtin.md 错例 2)', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ query: 'x', path: '../out' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_OUTSIDE', message: expect.stringContaining('../out') },
    })
  })

  // builtin.md 错误码表: a scope that does not exist is PATH_NOT_FOUND.
  it('reports PATH_NOT_FOUND for a missing scope', async () => {
    const result = await tool.execute(
      tool.inputSchema.parse({ query: 'x', path: 'missing-dir' }),
      makeContext(new FakeFsPort()),
    )

    expect(result).toEqual({
      ok: false,
      error: { code: 'PATH_NOT_FOUND', message: expect.stringContaining('missing-dir') },
    })
  })

  // S-02 E14: target is the full query; the summary clips the query at 108 chars.
  // E14's 300-character query exceeds the builtin.md field table cap (1–256),
  // so this exercises the same clipping at the legal maximum.
  it('keeps target as the full query and clips the summary query (S-02 E14)', async () => {
    const fs = new FakeFsPort()
    const longQuery = `${'q'.repeat(251)} todo`
    expect(longQuery).toHaveLength(256)
    fs.seedFile(ROOT, 'big.txt', `${longQuery}\n${longQuery}\n${longQuery}\n`)
    const input = tool.inputSchema.parse({ query: longQuery })

    const result = await tool.execute(input, makeContext(fs))
    const summary = tool.summarize?.((result as { output: unknown }).output)

    expect(tool.target?.(input)).toBe(longQuery)
    expect(summary).toBe(`searched "${'q'.repeat(108)}..." (3 matches)`)
  })

  // The matcher itself: literal, case-folded by default, case-sensitive on demand.
  it('matches literal substrings with the documented case behavior', () => {
    expect(lineMatches('// TODO: fix', 'todo')).toBe(true)
    expect(lineMatches('// TODO: fix', 'todo', { caseSensitive: true })).toBe(false)
    expect(lineMatches('// TODO: fix', 'DO: f')).toBe(true)
    expect(lineMatches('clean line', 'todo')).toBe(false)
  })
})
