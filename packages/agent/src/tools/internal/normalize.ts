import { z } from 'zod'
import type { ZodType } from 'zod'

/**
 * Tool input normalization (specs/tools/SPEC.md R17–R19, card C5; design
 * adapted from ZCode v2 `tool/12-input-normalization.md`, written fresh):
 * model mistakes that a schema can still accept — a BOM, a dropped closing
 * brace, `"30000"` for a number, a wrong-but-obvious field name — are repaired
 * before the strict parse instead of failing the call. Pure functions only;
 * the runner owns the error codes and the frames.
 */

/** Structural view of the JSON Schema parts the normalization reads. */
interface JsonSchemaNode {
  type?: string | readonly string[]
  properties?: Record<string, JsonSchemaNode>
  required?: readonly string[]
  default?: unknown
}

/** The normalize step's output: a repaired input, or the unparsable marker. */
export interface NormalizedToolInput {
  /**
   * The argument value for the strict schema parse: `{}` for whitespace-only
   * or unparsable text, otherwise the parsed (aliased, coerced) object.
   */
  input: unknown
  /**
   * Set only when the text stayed unparsable after repair: the first 120
   * characters of the BOM-stripped text, for the runner's
   * `INVALID_ARGUMENTS_JSON` message (R17). `input` is then `{}`.
   */
  unparsablePreview?: string
}

const UTF8_BOM = '\uFEFF'
/** R17: the unparsable-JSON message carries at most this many text characters. */
const PREVIEW_LENGTH = 120
/** R17: at most two `}`-appending repair attempts for a missing final brace. */
const MAX_REPAIR_ATTEMPTS = 2
/** R18: the string forms accepted for a number/integer field. */
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/

function tryParse(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * R17 step 1: strip the BOM, treat whitespace-only text as `{}`, parse, and
 * on failure repair a top-level object missing its final brace by appending
 * `}` at most twice. Anything else marks the text unparsable.
 */
function parseArgumentText(text: string): { value: unknown; preview?: string } {
  const stripped = text.startsWith(UTF8_BOM) ? text.slice(UTF8_BOM.length) : text
  if (stripped.trim() === '') return { value: {} }
  const direct = tryParse(stripped)
  if (direct.ok) return { value: direct.value }
  if (stripped.trimStart().startsWith('{')) {
    let repaired = stripped
    for (let attempt = 0; attempt < MAX_REPAIR_ATTEMPTS; attempt++) {
      repaired = `${repaired}}`
      const parsed = tryParse(repaired)
      if (parsed.ok) return { value: parsed.value }
    }
  }
  return { value: {}, preview: stripped.slice(0, PREVIEW_LENGTH) }
}

/**
 * R19: rename unknown keys equal (case-insensitively) to an alias to the
 * alias's target field; a target that is already present wins and the unknown
 * key is dropped. Real fields (exact `properties` names) are never touched,
 * and with several aliases for one target the first rename wins.
 */
function applyAliases(
  input: Record<string, unknown>,
  properties: Record<string, JsonSchemaNode> | undefined,
  aliases: Readonly<Record<string, string>> | undefined,
): Record<string, unknown> {
  if (aliases === undefined || properties === undefined) return input
  const byLowerName = new Map<string, string>()
  for (const [alias, target] of Object.entries(aliases)) byLowerName.set(alias.toLowerCase(), target)
  const out: Record<string, unknown> = { ...input }
  for (const key of Object.keys(input)) {
    if (Object.hasOwn(properties, key)) continue
    const target = byLowerName.get(key.toLowerCase())
    if (target === undefined) continue
    if (Object.hasOwn(out, target)) {
      delete out[key]
      continue
    }
    out[target] = out[key]
    delete out[key]
  }
  return out
}

/** The property's JSON types; empty when the schema carries no usable `type`. */
function typesOf(property: JsonSchemaNode): string[] {
  const type = property.type
  if (type === undefined) return []
  return typeof type === 'string' ? [type] : [...type]
}

/**
 * R18: coerce top-level values toward the type their property declares.
 * Numeric strings for integer/number, `true`/`false` for boolean, parseable
 * JSON strings for object/array; strings for string properties are never
 * touched, `null` is removed for non-nullable defaulted/optional properties
 * and left to the schema otherwise.
 */
function applyCoercion(input: Record<string, unknown>, schema: JsonSchemaNode): Record<string, unknown> {
  const properties = schema.properties
  if (properties === undefined) return input
  const required = schema.required ?? []
  const out: Record<string, unknown> = { ...input }
  for (const [key, value] of Object.entries(input)) {
    const property = properties[key]
    if (property === undefined) continue
    const types = typesOf(property)
    if (value === null) {
      // Only a known non-nullable type can conclude "removable"; a nullable or
      // type-less property lets the strict schema decide (R18).
      if (types.length === 0 || types.includes('null')) continue
      if (Object.hasOwn(property, 'default') || !required.includes(key)) delete out[key]
      continue
    }
    if (typeof value !== 'string' || types.includes('string') || types.length === 0) continue
    if (types.includes('integer') || types.includes('number')) {
      if (NUMERIC_STRING.test(value)) out[key] = Number(value)
    } else if (types.includes('boolean')) {
      if (value === 'true') out[key] = true
      else if (value === 'false') out[key] = false
    } else if (types.includes('object') || types.includes('array')) {
      const head = value.trimStart()
      if (head.startsWith('{') || head.startsWith('[')) {
        const parsed = tryParse(value)
        if (parsed.ok) out[key] = parsed.value
      }
    }
  }
  return out
}

/**
 * The runner's pre-parse step (R17 → R19 → R18, in that order): repair the
 * argument text, rename aliased unknown keys, then coerce values to the
 * schema's declared types. Everything the strict parse later sees — and
 * therefore permission and `tool.call.created` — is the normalized input.
 */
export function normalizeToolInput(
  argumentsText: string,
  inputSchema: ZodType<unknown>,
  aliases?: Readonly<Record<string, string>>,
): NormalizedToolInput {
  const parsed = parseArgumentText(argumentsText)
  if (parsed.preview !== undefined) return { input: {}, unparsablePreview: parsed.preview }
  if (!isRecord(parsed.value)) return { input: parsed.value }
  // Same generator call the registry uses for the catalog (R18), so the
  // coercion reads exactly the types the model was shown.
  const schema = z.toJSONSchema(inputSchema) as JsonSchemaNode
  const aliased = applyAliases(parsed.value, schema.properties, aliases)
  return { input: applyCoercion(aliased, schema) }
}

/**
 * R20: render every zod issue as `path: message` (dotted path, `input` when
 * empty), joined with `; ` — the runner prefixes `invalid input: `.
 */
export function formatSchemaIssues(
  issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>,
): string {
  return issues
    .map((issue) => {
      const path = issue.path.map(String).join('.')
      return path === '' ? `input: ${issue.message}` : `${path}: ${issue.message}`
    })
    .join('; ')
}
