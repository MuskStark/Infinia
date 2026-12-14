import type { JsonValue } from '@infinia/v2-protocol'

import type {
  TemplateCollectResult,
  TemplateContext,
  TemplateParseResult,
  TemplateRef,
  TemplateRenderResult,
  TemplateSegment,
} from './model.js'
import { isPlainObject } from './model.js'

/**
 * Template engine (S-10 §参数模板语法, card R2.8a). Pure functions: parse
 * `{{ … }}` paths, render a params/expr value against a run context and
 * collect references for the compiler. Replacement segments keep JSON types
 * when they are the whole (trimmed) string and stringify when embedded;
 * `\{{`, `\\` and `\x` escapes apply to literal text only.
 */

const SEGMENT_CHARS = /^[A-Za-z0-9_-]+$/
const FIELD_CHARS = /^[A-Za-z0-9_]+$/

function syntaxError(message: string): TemplateParseResult {
  return { ok: false, message }
}

/**
 * Parses the path inside one replacement segment. Grammar (S-10):
 * `input.<fieldId>` (exactly one field segment) or
 * `nodes.<nodeId>.output[.<subpath>]` with object-key / array-index segments.
 */
function parsePath(path: string): TemplateRef | string {
  if (path === '') return 'empty template path'
  const segments = path.split('.')
  if (segments.some((s) => s === '')) return `empty path segment in "${path}"`
  const root = segments[0]
  if (root === 'input') {
    const field = segments[1]
    if (segments.length !== 2 || field === undefined) {
      return `"input." paths take exactly one field segment: "${path}"`
    }
    if (!FIELD_CHARS.test(field)) return `illegal character in input field "${field}"`
    return { root: 'input', field }
  }
  if (root === 'nodes') {
    const node = segments[1]
    const output = segments[2]
    if (node === undefined || output === undefined || segments.length < 3) {
      return `"nodes." paths need <nodeId>.output: "${path}"`
    }
    if (!SEGMENT_CHARS.test(node)) return `illegal character in node id "${node}"`
    if (output !== 'output') return `missing output segment: "${path}"`
    const rest = segments.slice(3)
    for (const key of rest) {
      if (!SEGMENT_CHARS.test(key)) return `illegal character in path segment "${key}"`
    }
    return { root: 'nodes', node, path: rest }
  }
  return `unknown path root "${String(root)}" (use input.<field> or nodes.<id>.output)`
}

/**
 * Splits one string into text and reference segments (S-10 §参数模板语法).
 * Escapes: `\{{` → literal `{{`, `\\` → literal `\`, `\x` → `\x`; a trailing
 * lone `\` stays a literal backslash. Bare `}}` outside a segment is text.
 */
export function parseTemplateString(source: string): TemplateParseResult {
  const segments: TemplateSegment[] = []
  let text = ''
  let i = 0
  const flush = (): void => {
    if (text !== '') {
      segments.push({ kind: 'text', text })
      text = ''
    }
  }
  while (i < source.length) {
    const ch = source[i]
    if (ch === '\\' && i + 1 < source.length) {
      const next = source[i + 1]
      if (next === '{' && source[i + 2] === '{') {
        text += '{{'
        i += 3
      } else if (next === '\\') {
        text += '\\'
        i += 2
      } else {
        text += '\\' + next
        i += 2
      }
      continue
    }
    if (ch === '\\') {
      // Trailing lone backslash.
      text += '\\'
      i += 1
      continue
    }
    if (ch === '{' && source[i + 1] === '{') {
      const close = source.indexOf('}}', i + 2)
      if (close === -1) return syntaxError(`unclosed "{{" at offset ${i}`)
      const ref = parsePath(source.slice(i + 2, close).trim())
      if (typeof ref === 'string') return syntaxError(ref)
      flush()
      segments.push({ kind: 'ref', ref })
      i = close + 2
      continue
    }
    text += ch
    i += 1
  }
  flush()
  return { ok: true, segments }
}

/**
 * Returns the single reference of a whole-string template (the trimmed
 * string is exactly one replacement segment), or null. The compiler uses
 * this for the R6 type-compatibility check, which applies to whole-string
 * input references only.
 */
export function wholeStringRef(source: string): TemplateRef | null {
  const trimmed = source.trim()
  const parsed = parseTemplateString(trimmed)
  if (!parsed.ok) return null
  if (parsed.segments.length !== 1) return null
  const only = parsed.segments[0]
  return only !== undefined && only.kind === 'ref' ? only.ref : null
}

function resolveRef(
  ref: TemplateRef,
  ctx: TemplateContext,
): { found: true; value: JsonValue } | { found: false } {
  if (ref.root === 'input') {
    if (!(ref.field in ctx.input)) return { found: false }
    return { found: true, value: ctx.input[ref.field] as JsonValue }
  }
  if (!(ref.node in ctx.nodes)) return { found: false }
  let current: JsonValue = ctx.nodes[ref.node] as JsonValue
  for (const key of ref.path) {
    if (Array.isArray(current)) {
      const index = Number(key)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { found: false }
      current = current[index] as JsonValue
    } else if (isPlainObject(current)) {
      if (!(key in current)) return { found: false }
      current = current[key] as JsonValue
    } else {
      return { found: false }
    }
  }
  return { found: true, value: current }
}

/**
 * Stringifies a resolved value for an embedded replacement (S-10): strings
 * as-is, numbers/booleans via String(), arrays/objects via JSON.stringify.
 * Null parses to nothing — an embedded null is a resolution failure.
 */
function stringifyEmbedded(value: JsonValue): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value === null) return null
  return JSON.stringify(value)
}

function describeRef(ref: TemplateRef): string {
  return ref.root === 'input' ? `input.${ref.field}` : `nodes.${ref.node}.output`
}

function renderString(source: string, ctx: TemplateContext): TemplateRenderResult {
  const parsed = parseTemplateString(source)
  if (!parsed.ok) return { ok: false, code: 'TEMPLATE_SYNTAX', message: parsed.message }
  const whole = wholeStringRef(source)
  if (whole !== null) {
    const resolved = resolveRef(whole, ctx)
    if (!resolved.found) {
      return {
        ok: false,
        code: 'TEMPLATE_UNRESOLVED',
        message: `template reference "${describeRef(whole)}" did not resolve to a value`,
      }
    }
    return { ok: true, value: resolved.value }
  }
  let out = ''
  for (const segment of parsed.segments) {
    if (segment.kind === 'text') {
      out += segment.text
      continue
    }
    const resolved = resolveRef(segment.ref, ctx)
    if (!resolved.found) {
      return {
        ok: false,
        code: 'TEMPLATE_UNRESOLVED',
        message: `template reference "${describeRef(segment.ref)}" did not resolve to a value`,
      }
    }
    const rendered = stringifyEmbedded(resolved.value)
    if (rendered === null) {
      return {
        ok: false,
        code: 'TEMPLATE_UNRESOLVED',
        message: `template reference "${describeRef(segment.ref)}" resolved to null in an embedded position`,
      }
    }
    out += rendered
  }
  return { ok: true, value: out }
}

/**
 * Renders every template string inside a params/expr JSON value against the
 * run context. Whole-string references keep their JSON type (E4); embedded
 * ones stringify (E2); failures carry `TEMPLATE_SYNTAX` or
 * `TEMPLATE_UNRESOLVED` for the engine to turn into step failures.
 */
export function renderTemplate(value: JsonValue, ctx: TemplateContext): TemplateRenderResult {
  if (typeof value === 'string') return renderString(value, ctx)
  if (Array.isArray(value)) {
    const rendered: JsonValue[] = []
    for (const item of value) {
      const result = renderTemplate(item, ctx)
      if (!result.ok) return result
      rendered.push(result.value)
    }
    return { ok: true, value: rendered }
  }
  if (isPlainObject(value)) {
    const rendered: Record<string, JsonValue> = {}
    for (const key of Object.keys(value)) {
      const result = renderTemplate(value[key] as JsonValue, ctx)
      if (!result.ok) return result
      rendered[key] = result.value
    }
    return { ok: true, value: rendered }
  }
  return { ok: true, value }
}

/**
 * Collects every reference in a params/expr value (compile-time input for
 * the `DANGLING_REF`/`FORWARD_REF`/`UNKNOWN_INPUT_FIELD` checks). Syntax
 * errors report the JSON path of the offending string in `at`.
 */
export function collectRefs(value: JsonValue): TemplateCollectResult {
  const refs: TemplateRef[] = []
  const walk = (node: JsonValue, at: string): { message: string; at: string } | null => {
    if (typeof node === 'string') {
      const parsed = parseTemplateString(node)
      if (!parsed.ok) return { message: parsed.message, at: at === '' ? '<root>' : at }
      for (const segment of parsed.segments) {
        if (segment.kind === 'ref') refs.push(segment.ref)
      }
      return null
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const error = walk(node[i] as JsonValue, `${at}.${i}`)
        if (error !== null) return error
      }
      return null
    }
    if (isPlainObject(node)) {
      for (const key of Object.keys(node)) {
        const error = walk(node[key] as JsonValue, at === '' ? key : `${at}.${key}`)
        if (error !== null) return error
      }
      return null
    }
    return null
  }
  const error = walk(value, '')
  if (error !== null) {
    return { ok: false, error: { code: 'TEMPLATE_SYNTAX', message: error.message, at: error.at } }
  }
  return { ok: true, refs }
}
