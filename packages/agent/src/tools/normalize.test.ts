import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { formatSchemaIssues, normalizeToolInput } from './internal/normalize.js'

/**
 * Pure-function coverage for the input-normalization helpers (specs/tools/
 * SPEC.md R17–R19, card C5). Runner-level end-to-end behavior lives in
 * runner-normalize.test.ts; these tests pin the text repair, coercion and
 * alias mechanics directly.
 */

/** list-dir-like schema: both fields defaulted (builtin.md). */
const listDirSchema = z.strictObject({ dir: z.string().default('.'), depth: z.number().int().default(1) })

describe('normalizeToolInput — argument text repair (R17)', () => {
  it('strips a leading UTF-8 BOM before parsing', () => {
    const result = normalizeToolInput('\uFEFF{"path":"a.ts"}', z.strictObject({ path: z.string() }))
    expect(result).toEqual({ input: { path: 'a.ts' } })
  })

  it('treats whitespace-only text as {}', () => {
    for (const text of ['', '   ', '\n\t \n']) {
      const result = normalizeToolInput(text, listDirSchema)
      expect(result).toEqual({ input: {} })
    }
  })

  it('repairs a missing final brace with one attempt', () => {
    const result = normalizeToolInput('{"dir":"src"', listDirSchema)
    expect(result).toEqual({ input: { dir: 'src' } })
  })

  it('repairs two missing braces within the two-attempt budget', () => {
    const result = normalizeToolInput('{"outer":{"inner":1', z.strictObject({ outer: z.object({ inner: z.number() }) }))
    expect(result).toEqual({ input: { outer: { inner: 1 } } })
  })

  it('gives up after two repair attempts and marks the text unparsable', () => {
    // Three missing braces ("outer", "inner", the argument object) — beyond repair.
    const result = normalizeToolInput('{"a":{"b":{"c":1', listDirSchema)
    expect(result.input).toEqual({})
    expect(result.unparsablePreview).toBe('{"a":{"b":{"c":1')
  })

  it('does not repair text that does not start with {', () => {
    const result = normalizeToolInput('"just a string', listDirSchema)
    expect(result.input).toEqual({})
    expect(result.unparsablePreview).toBe('"just a string')
  })

  it('truncates the unparsable preview to the first 120 characters of the stripped text', () => {
    const bomAndText = `\uFEFFnot json ${'x'.repeat(300)}`
    const result = normalizeToolInput(bomAndText, listDirSchema)
    expect(result.unparsablePreview).toBe(`not json ${'x'.repeat(120 - 'not json '.length)}`)
  })
})

describe('normalizeToolInput — schema-aware coercion (R18)', () => {
  it('coerces numeric strings for integer and number fields', () => {
    const schema = z.strictObject({ i: z.number().int().optional(), n: z.number().optional() })
    const result = normalizeToolInput('{"i":"30000","n":"-12.5"}', schema)
    expect(result.input).toEqual({ i: 30000, n: -12.5 })
  })

  it('leaves non-numeric strings untouched for number fields', () => {
    const schema = z.strictObject({ i: z.number().int().optional() })
    const result = normalizeToolInput('{"i":"1e3"}', schema)
    expect(result.input).toEqual({ i: '1e3' })
  })

  it('coerces "true"/"false" for boolean fields, case-sensitively', () => {
    const schema = z.strictObject({ a: z.boolean().optional(), b: z.boolean().optional(), c: z.boolean().optional() })
    const result = normalizeToolInput('{"a":"true","b":"false","c":"TRUE"}', schema)
    expect(result.input).toEqual({ a: true, b: false, c: 'TRUE' })
  })

  it('never touches strings for string properties ("123" stays a path)', () => {
    const schema = z.strictObject({ path: z.string() })
    const result = normalizeToolInput('{"path":"123"}', schema)
    expect(result.input).toEqual({ path: '123' })
  })

  it('parses JSON strings for object and array properties', () => {
    const schema = z.strictObject({ o: z.object({ a: z.number() }).optional(), arr: z.array(z.string()).optional() })
    const result = normalizeToolInput('{"o":"{\\"a\\":1}","arr":"[\\"x\\"]"}', schema)
    expect(result.input).toEqual({ o: { a: 1 }, arr: ['x'] })
  })

  it('leaves strings that do not start with { or [ untouched for object properties', () => {
    const schema = z.strictObject({ o: z.object({ a: z.number() }).optional() })
    const result = normalizeToolInput('{"o":"object-like text"}', schema)
    expect(result.input).toEqual({ o: 'object-like text' })
  })

  it('removes null for properties with a default', () => {
    const result = normalizeToolInput('{"dir":null}', listDirSchema)
    expect(result.input).toEqual({})
  })

  it('removes null for optional properties and keeps it for required ones', () => {
    const schema = z.strictObject({ glob: z.string().optional(), path: z.string() })
    const removed = normalizeToolInput('{"glob":null,"path":"a.ts"}', schema)
    expect(removed.input).toEqual({ path: 'a.ts' })
    const kept = normalizeToolInput('{"path":null}', schema)
    expect(kept.input).toEqual({ path: null })
  })

  it('leaves null for nullable properties to the schema', () => {
    const schema = z.strictObject({ glob: z.string().nullable().optional() })
    const result = normalizeToolInput('{"glob":null}', schema)
    expect(result.input).toEqual({ glob: null })
  })

  it('passes non-object JSON values through untouched', () => {
    const result = normalizeToolInput('[1,2]', listDirSchema)
    expect(result.input).toEqual([1, 2])
  })
})

describe('normalizeToolInput — field aliases (R19)', () => {
  const aliases = { path: 'dir', directory: 'dir', dir_path: 'dir' } as const

  it('renames an unknown key to its target', () => {
    const result = normalizeToolInput('{"path":"src"}', listDirSchema, aliases)
    expect(result.input).toEqual({ dir: 'src' })
  })

  it('matches aliases case-insensitively', () => {
    const result = normalizeToolInput('{"Directory":"src"}', listDirSchema, aliases)
    expect(result.input).toEqual({ dir: 'src' })
  })

  it('drops the unknown key when the target is already present', () => {
    const result = normalizeToolInput('{"dir":"a","path":"b"}', listDirSchema, aliases)
    expect(result.input).toEqual({ dir: 'a' })
  })

  it('leaves real fields untouched even when they collide with an alias name elsewhere', () => {
    const readFileAliases = { file: 'path', filepath: 'path', file_path: 'path' } as const
    const readFileSchema = z.strictObject({ path: z.string() })
    const result = normalizeToolInput('{"path":"a.ts"}', readFileSchema, readFileAliases)
    expect(result.input).toEqual({ path: 'a.ts' })
  })

  it('renames before coercion so the renamed value is coerced too', () => {
    const schema = z.strictObject({ command: z.string(), timeoutMs: z.number().int().optional() })
    const result = normalizeToolInput('{"cmd":"echo hi","timeoutMs":"30000"}', schema, { cmd: 'command', script: 'command' })
    expect(result.input).toEqual({ command: 'echo hi', timeoutMs: 30000 })
  })

  it('lets the first alias win when several aliases map to the same target', () => {
    const result = normalizeToolInput('{"file":"a","filepath":"b"}', z.strictObject({ path: z.string() }), {
      file: 'path',
      filepath: 'path',
    })
    expect(result.input).toEqual({ path: 'a' })
  })
})

describe('formatSchemaIssues (R20)', () => {
  it('joins every issue with "; " using zod path + message', () => {
    const schema = z.strictObject({ path: z.string() })
    const checked = schema.safeParse({ path: 42, extra: 1 })
    if (checked.success) throw new Error('expected the probe parse to fail')
    // The runner prefixes the joined list with "invalid input: ".
    const message = formatSchemaIssues(checked.error.issues)
    expect(message).toBe(
      'path: Invalid input: expected string, received number; input: Unrecognized key: "extra"',
    )
  })

  it('renders an empty issue path as "input"', () => {
    const message = formatSchemaIssues([{ path: [], message: 'Unrecognized key: "x"' }])
    expect(message).toBe('input: Unrecognized key: "x"')
  })
})
