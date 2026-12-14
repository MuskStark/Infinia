/*
 * Tool-detail derivation from `tool.call.completed.output` (third walkthrough
 * item 3), against the specs/tools/builtin.md success-output shapes: the
 * write-file/edit-file diff parses into highlighted rows, run-command's
 * stdout+stderr concatenate into the command-output view (exit code and
 * truncation flag carried), search matches land in the search view with
 * their snippets, search-web results map to web links (the spec's known
 * snippet difference), and everything unknown or unfinished stays "no
 * detail yet".
 */
import { describe, expect, it } from 'vitest'

import { parseDiffLines } from './diffLines.js'
import { detailFromOutput, detailOfStep } from './outputDetail.js'

const WRITE_FILE_OUTPUT = {
  path: 'docs/note.md',
  addedLines: 1,
  removedLines: 0,
  diff: '--- /dev/null\n+++ b/docs/note.md\n@@ -0,0 +1 @@\n+# hi',
}

describe('detailFromOutput — file diff (write-file / edit-file)', () => {
  it('maps {path, diff} to the file-diff view with add/remove/context rows', () => {
    const detail = detailFromOutput(WRITE_FILE_OUTPUT)
    expect(detail.kind).toBe('file-diff')
    if (detail.kind !== 'file-diff') return
    expect(detail.path).toBe('docs/note.md')
    expect(detail.lines).toEqual([
      { kind: 'context', text: '--- /dev/null' },
      { kind: 'context', text: '+++ b/docs/note.md' },
      { kind: 'context', text: '@@ -0,0 +1 @@' },
      { kind: 'add', text: '# hi' },
    ])
  })
})

describe('detailFromOutput — command output (run-command)', () => {
  it('concatenates stdout+stderr and carries exit code and truncation', () => {
    const detail = detailFromOutput({
      command: "printf 'infinia e2e smoke file' > e2e-smoke.txt",
      stdout: 'smoke\n',
      stderr: 'warn: near-miss\n',
      exitCode: 3,
      truncated: true,
    })
    expect(detail).toEqual({
      kind: 'command-output',
      command: "printf 'infinia e2e smoke file' > e2e-smoke.txt",
      exitCode: 3,
      output: 'smoke\nwarn: near-miss\n',
      truncated: true,
    })
  })
})

describe('detailFromOutput — search', () => {
  it('maps {query, matches} to the search view keeping path, line and snippet', () => {
    const detail = detailFromOutput({
      query: 'TODO',
      matches: [
        { path: 'a.ts', line: 3, snippet: '// TODO: fix' },
        { path: 'b.ts', line: 1, snippet: '// todo later' },
      ],
      truncated: false,
    })
    expect(detail).toEqual({
      kind: 'search',
      query: 'TODO',
      matches: [
        { path: 'a.ts', line: 3, snippet: '// TODO: fix' },
        { path: 'b.ts', line: 1, snippet: '// todo later' },
      ],
    })
  })
})

describe('detailFromOutput — web shapes', () => {
  it('maps fetch output to the web view with its links', () => {
    const detail = detailFromOutput({
      url: 'https://example.com/a',
      title: 'Example',
      summary: 'an extract',
      links: [{ url: 'https://example.com/b', title: 'next' }],
      truncated: false,
    })
    expect(detail).toEqual({
      kind: 'web',
      title: 'Example',
      summary: 'an extract',
      links: [{ url: 'https://example.com/b', title: 'next' }],
    })
  })

  it('maps search-web results to web links under the query as title', () => {
    const detail = detailFromOutput({
      query: 'infinia agpl',
      results: [{ url: 'https://example.com/x', title: 'Infinia', snippet: 'dropped per spec' }],
      truncated: false,
    })
    expect(detail).toEqual({
      kind: 'web',
      title: 'infinia agpl',
      links: [{ url: 'https://example.com/x', title: 'Infinia' }],
    })
  })
})

describe('detailFromOutput — fallbacks', () => {
  it('reports no detail for shapes it cannot narrow', () => {
    expect(detailFromOutput(undefined)).toEqual({ kind: 'none' })
    expect(detailFromOutput('text')).toEqual({ kind: 'none' })
    expect(detailFromOutput({ path: 'a.ts', addedLines: 1 })).toEqual({ kind: 'none' })
    expect(detailFromOutput({ command: 'ls' })).toEqual({ kind: 'none' })
    expect(detailFromOutput({ query: 'q', matches: 'nope' })).toEqual({ kind: 'none' })
  })

  it('reports no detail for a step that has not completed', () => {
    expect(detailOfStep({ status: 'running', output: WRITE_FILE_OUTPUT })).toEqual({ kind: 'none' })
    expect(detailOfStep({ status: 'completed', output: WRITE_FILE_OUTPUT }).kind).toBe('file-diff')
  })
})

describe('parseDiffLines', () => {
  it('marks +/- rows and keeps headers and hunks as context, dropping the phantom trailing row', () => {
    expect(parseDiffLines('--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n\nctx\n')).toEqual([
      { kind: 'context', text: '--- a/a.ts' },
      { kind: 'context', text: '+++ b/a.ts' },
      { kind: 'context', text: '@@ -1 +1 @@' },
      { kind: 'remove', text: 'old' },
      { kind: 'add', text: 'new' },
      { kind: 'context', text: '' },
      { kind: 'context', text: 'ctx' },
    ])
  })
})
