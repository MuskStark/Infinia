/**
 * Plan validation (specs/excel/SPEC.md R8, cards R6.2a/R8.1): a zod schema
 * pass for the shape, then filePrefix separators, then per-mode rules — the
 * first violation wins and its dotted path goes into `details.path`. Sync and
 * filesystem-free: header-text columns and "every sheet" stay unresolved here
 * and are resolved by `planSplit` once the workbook is open.
 */

import { z } from 'zod'

import { ExcelError } from './error.js'

/** One non-copy rule of `rules` mode after normalisation (`headerRow` defaults to 1). */
export interface SplitRule {
  sheet: string
  /** 1-based header row count; rows above it are the header area. */
  headerRow: number
  /** 0-based column index, or the header text resolved by `planSplit`. */
  column: number | string
}

/**
 * Normalised split mode (spec 计划/R8). String columns stay header-text
 * selectors — `planSplit` resolves them to 0-based indexes; `sheets: []` in
 * `sheet` mode means "every sheet", also expanded by `planSplit`. Whole rules
 * collapse into the `whole` sheet list, ordered as written.
 */
export type SplitBy =
  | { mode: 'sheet'; sheets: string[] }
  | { mode: 'column'; sheet: string; column: number | string }
  | { mode: 'rules'; rules: SplitRule[]; copyAll: string[]; whole: string[] }

/** A plan after validation; `filePrefix` is '' when absent (R8). */
export interface ValidatedPlan {
  source: string
  filePrefix: string
  by: SplitBy
}

/** 0-based column index or header text (R8). */
const columnSchema = z.union([z.number().int().nonnegative(), z.string()])

const ruleSchema = z.strictObject({
  sheet: z.string(),
  headerRow: z.number().int().min(1).optional(),
  column: columnSchema.optional(),
  copyAll: z.boolean().optional(),
  whole: z.boolean().optional(),
})

const bySchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('sheet'), sheets: z.array(z.string()).optional() }),
  z.strictObject({ mode: z.literal('column'), sheet: z.string(), column: columnSchema }),
  z.strictObject({ mode: z.literal('rules'), rules: z.array(ruleSchema).min(1).max(50) }),
])

const planSchema = z.strictObject({
  source: z.string().min(1),
  filePrefix: z.string().max(80).optional(),
  by: bySchema,
})

/** `INVALID_PLAN` pointing at the first violating field (R8). */
function invalidPlan(path: string): ExcelError {
  return new ExcelError('INVALID_PLAN', `invalid plan at ${path}`, { path })
}

/** Dotted path of the first zod issue (e.g. `by.rules.0.column`). */
function dottedPath(error: z.ZodError): string {
  const issue = error.issues[0]
  if (issue === undefined) return ''
  const segments = issue.path.map((segment) => String(segment))
  // Strict-object issues report the offending key separately from the path.
  if (issue.code === 'unrecognized_keys') {
    const keys = (issue as { keys?: unknown[] }).keys
    const first = Array.isArray(keys) ? keys[0] : undefined
    if (typeof first === 'string') segments.push(first)
  }
  return segments.join('.')
}

/** De-duplicate keeping the first occurrence and the original order. */
function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}

/** `DUPLICATE_RULE` naming the over-claimed sheet (R8). */
function duplicateRule(sheet: string): ExcelError {
  return new ExcelError('DUPLICATE_RULE', `duplicate split rule for sheet ${sheet}`, {
    sheet,
  })
}

/** Validate a plan (R8): schema shape → filePrefix separators → per-mode rules. */
export function validatePlan(plan: unknown): ValidatedPlan {
  const parsed = planSchema.safeParse(plan)
  if (!parsed.success) throw invalidPlan(dottedPath(parsed.error))
  const data = parsed.data
  const filePrefix = data.filePrefix ?? ''
  if (filePrefix.includes('/') || filePrefix.includes('\\')) {
    throw new ExcelError('INVALID_PLAN', 'filePrefix must not contain path separators', {
      path: 'filePrefix',
    })
  }
  return { source: data.source, filePrefix, by: normaliseBy(data.by) }
}

function normaliseBy(by: z.output<typeof bySchema>): SplitBy {
  if (by.mode === 'sheet') {
    if (by.sheets !== undefined && by.sheets.length === 0) throw invalidPlan('by.sheets')
    return { mode: 'sheet', sheets: dedupe(by.sheets ?? []) }
  }
  if (by.mode === 'column') return { mode: 'column', sheet: by.sheet, column: by.column }
  const rules: SplitRule[] = []
  const copyAll: string[] = []
  const whole: string[] = []
  const splitSheets = new Set<string>()
  for (const [index, rule] of by.rules.entries()) {
    if (rule.whole === true) {
      // A whole rule writes the sheet into one file of its own; it carries
      // neither a split column, nor copyAll, nor a header row beyond 1 (R8).
      if (rule.column !== undefined) throw invalidPlan(`by.rules.${index}.column`)
      if (rule.copyAll === true) throw invalidPlan(`by.rules.${index}.copyAll`)
      if (rule.headerRow !== undefined && rule.headerRow !== 1) {
        throw invalidPlan(`by.rules.${index}.headerRow`)
      }
      if (splitSheets.has(rule.sheet)) throw duplicateRule(rule.sheet)
      splitSheets.add(rule.sheet)
      whole.push(rule.sheet)
      continue
    }
    if (rule.copyAll === true) {
      // A copyAll rule carries neither a split column nor a header row (R8).
      if (rule.column !== undefined) throw invalidPlan(`by.rules.${index}.column`)
      if (rule.headerRow !== undefined && rule.headerRow !== 1) {
        throw invalidPlan(`by.rules.${index}.headerRow`)
      }
      copyAll.push(rule.sheet)
      continue
    }
    if (rule.column === undefined) throw invalidPlan(`by.rules.${index}.column`)
    if (splitSheets.has(rule.sheet)) throw duplicateRule(rule.sheet)
    splitSheets.add(rule.sheet)
    rules.push({ sheet: rule.sheet, headerRow: rule.headerRow ?? 1, column: rule.column })
  }
  if (rules.length === 0 && whole.length === 0) {
    throw new ExcelError('NO_SPLIT_RULES', 'rules must contain at least one whole or column rule')
  }
  return { mode: 'rules', rules, copyAll: dedupe(copyAll), whole: dedupe(whole) }
}
