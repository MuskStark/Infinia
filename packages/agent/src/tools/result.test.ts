import { describe, expect, it } from 'vitest'

import { isImageOutput, toToolResultPart, trimSummary, trimToolOutput } from './result.js'
import type { ToolResult } from './types.js'

describe('trimToolOutput (S-05 R12, spec E8/E9 〔2026-12-13 修订〕)', () => {
  it('trims every string member independently, keeping the structure (explicit 32768)', () => {
    const output = {
      command: 'big',
      stdout: 'a'.repeat(40_000),
      stderr: '',
      nested: { note: 'b'.repeat(40_000) },
      list: ['c'.repeat(40_000), 'small'],
    }
    const trimmed = trimToolOutput(output, 32_768) as typeof output
    expect(trimmed.command).toBe('big')
    expect(trimmed.stderr).toBe('')
    expect(trimmed.stdout).toContain('[truncated: 15424 bytes omitted]')
    expect(trimmed.stdout.startsWith('a'.repeat(16_384))).toBe(true)
    expect(trimmed.stdout.endsWith('a'.repeat(8_192))).toBe(true)
    expect(trimmed.nested.note).toContain('[truncated: 15424 bytes omitted]')
    expect(trimmed.list[0]).toContain('[truncated: 15424 bytes omitted]')
    expect(trimmed.list[1]).toBe('small')
  })

  it('E8: the default threshold is the policy default 50000', () => {
    const trimmed = trimToolOutput({ text: 'a'.repeat(60_000) }) as { text: string }
    expect(trimmed.text).toContain('[truncated: 22500 bytes omitted]')
    expect(trimmed.text.startsWith('a'.repeat(25_000))).toBe(true)
    expect(trimmed.text.endsWith('a'.repeat(12_500))).toBe(true)
  })

  it('leaves output at or below the default threshold per string untouched', () => {
    const exact = 'x'.repeat(50_000)
    const output = { text: exact }
    expect(trimToolOutput(output)).toEqual({ text: exact })
  })

  it('keeps an image-shaped output (mediaType + contentBase64) unchanged (S-05 R13)', () => {
    const image = { kind: 'image', path: 'logo.png', mediaType: 'image/png', contentBase64: 'QUJD' }
    expect(trimToolOutput(image)).toBe(image)
  })

  it('passes primitives through', () => {
    expect(trimToolOutput(42)).toBe(42)
    expect(trimToolOutput(null)).toBe(null)
  })
})

describe('isImageOutput (S-05 R13)', () => {
  it('recognizes objects carrying both mediaType and contentBase64 strings', () => {
    expect(isImageOutput({ kind: 'image', mediaType: 'image/png', contentBase64: 'AA' })).toBe(true)
    expect(isImageOutput({ mediaType: 'image/png' })).toBe(false)
    expect(isImageOutput({ contentBase64: 'AA' })).toBe(false)
    expect(isImageOutput({ mediaType: 42, contentBase64: 'AA' })).toBe(false)
    expect(isImageOutput('text')).toBe(false)
    expect(isImageOutput(null)).toBe(false)
  })
})

describe('trimSummary (S-02 R9)', () => {
  it('keeps summaries of up to 120 characters', () => {
    expect(trimSummary('x'.repeat(120))).toHaveLength(120)
  })

  it('cuts longer summaries to 117 characters plus an ellipsis', () => {
    const trimmed = trimSummary('x'.repeat(200))
    expect(trimmed).toHaveLength(120)
    expect(trimmed).toBe(`${'x'.repeat(117)}...`)
  })
})

describe('toToolResultPart (S-05 R13 backfill shape)', () => {
  it('wraps a text output as a single text part carrying the same JSON', () => {
    const result: ToolResult = { ok: true, output: { stdout: 'ok', exitCode: 0 } }
    const part = toToolResultPart('c1', result)
    expect(part.type).toBe('tool_result')
    expect(part.callId).toBe('c1')
    expect(part.isError).toBe(false)
    expect(part.content).toEqual([{ type: 'text', text: JSON.stringify(result.output) }])
  })

  it('extracts an image-shaped output into an image content block instead of text', () => {
    const result: ToolResult = {
      ok: true,
      output: { kind: 'image', path: 'logo.png', mediaType: 'image/png', contentBase64: 'QUJD' },
    }
    const part = toToolResultPart('c1', result)
    expect(part.isError).toBe(false)
    expect(part.content).toEqual([{ type: 'image', mediaType: 'image/png', data: 'QUJD' }])
  })

  // Spec S-26 E10 first half (R10): an image output that also carries a
  // non-empty `text` becomes a [text, image] pair — the text member itself,
  // not a JSON dump of the whole object.
  it('E10: an image output with a non-empty text member becomes a text part then an image part', () => {
    const result: ToolResult = {
      ok: true,
      output: {
        kind: 'computer-observation',
        app: 'Notes',
        window: { id: 'w1', title: 'Notes' },
        text: 'window "Notes"',
        truncated: [],
        mediaType: 'image/jpeg',
        contentBase64: 'QUJD',
        width: 800,
        height: 600,
      },
    }
    const part = toToolResultPart('c1', result)
    expect(part.isError).toBe(false)
    expect(part.content).toEqual([
      { type: 'text', text: 'window "Notes"' },
      { type: 'image', mediaType: 'image/jpeg', data: 'QUJD' },
    ])
  })

  // Spec S-26 E10 second half: without a text member (read-file's image), and
  // with a non-string or empty one, the shape is unchanged — image only.
  it('E10: an image output without a usable text member still yields only the image part', () => {
    const withoutText: ToolResult = {
      ok: true,
      output: { kind: 'image', path: 'logo.png', mediaType: 'image/png', contentBase64: 'QUJD' },
    }
    expect(toToolResultPart('c1', withoutText).content).toEqual([{ type: 'image', mediaType: 'image/png', data: 'QUJD' }])
    const emptyText: ToolResult = {
      ok: true,
      output: { mediaType: 'image/jpeg', contentBase64: 'QUJD', text: '' },
    }
    expect(toToolResultPart('c1', emptyText).content).toEqual([{ type: 'image', mediaType: 'image/jpeg', data: 'QUJD' }])
    const nonStringText: ToolResult = {
      ok: true,
      output: { mediaType: 'image/jpeg', contentBase64: 'QUJD', text: 42 },
    }
    expect(toToolResultPart('c1', nonStringText).content).toEqual([{ type: 'image', mediaType: 'image/jpeg', data: 'QUJD' }])
  })

  it('keeps a text+image output verbatim in the event output (the tool caps its own text)', () => {
    const output = { kind: 'computer-observation', text: 'tree', mediaType: 'image/jpeg', contentBase64: 'QUJD' }
    expect(trimToolOutput(output)).toBe(output)
  })

  it('marks an error result with isError and a text body', () => {
    const result: ToolResult = { ok: false, error: { code: 'FILE_NOT_FOUND', message: 'no such file' } }
    const part = toToolResultPart('c1', result)
    expect(part.isError).toBe(true)
    expect(part.content).toEqual([{ type: 'text', text: 'FILE_NOT_FOUND: no such file' }])
  })
})
