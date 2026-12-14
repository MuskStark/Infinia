/**
 * Tool definitions of the built-in `excel` server (specs/excel/SPEC.md 接口
 * table, card R6.3b): hand-written JSON Schema `inputSchema`s, the `_meta.ui`
 * App binding in both the preferred and the legacy flat key, the annotations
 * the table lists, and the strict argument schemas the server answers before
 * the engine runs. The English descriptions restate the plan shape and the
 * error-code list so the model can recover from an error without a retry
 * conversation. Deep plan validation stays in the engine (`validatePlan`),
 * which reports `INVALID_PLAN` with the precise `details.path`. 〔2026-12-12
 * 修订 · 卡 R9.9〕every path may be project-relative or absolute (specs/excel
 * R1 修订); `browse` stays workspace-relative.
 */

import { z } from 'zod'

/** Connection id of the built-in excel server (S-07 R31, specs/excel R22). */
export const EXCEL_SERVER_ID = 'excel'

/** App resource URI of the wizard UI (specs/excel App 资源). */
export const EXCEL_RESOURCE_URI = 'ui://excel/splitter'

/** MIME type of the wizard HTML (specs/excel App 资源). */
export const EXCEL_APP_MIME = 'text/html;profile=mcp-app'

export type ExcelToolName = 'analyze' | 'estimate' | 'split' | 'browse'

/** Argument envelopes, validated before anything reaches the engine. */
export const ANALYZE_ARGUMENTS = z.strictObject({ path: z.string() })
export const ESTIMATE_ARGUMENTS = z.strictObject({ plan: z.record(z.string(), z.unknown()) })
export const SPLIT_ARGUMENTS = z.strictObject({
  plan: z.record(z.string(), z.unknown()),
  outputDir: z.string().optional(),
})
export const BROWSE_ARGUMENTS = z.strictObject({
  path: z.string().optional(),
  kind: z.enum(['workbook', 'directory']).optional(),
})

interface ExcelToolAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
  /** Card R6.3b: `split` may run up to 300000 ms before the host times it out. */
  readonly timeoutHint?: number
}

export interface ExcelToolInputSchema {
  readonly type: 'object'
  readonly properties: Record<string, object>
  readonly additionalProperties: false
  readonly required?: string[]
  /** The SDK's tool schema carries a catch-all index signature. */
  readonly [key: string]: unknown
}

export interface ExcelToolDefinition {
  readonly name: ExcelToolName
  readonly description: string
  readonly annotations: ExcelToolAnnotations
  readonly inputSchema: ExcelToolInputSchema
  /** `_meta` of the listed tool: the App binding plus the legacy flat key. */
  readonly meta: Record<string, unknown>
}

const RULE_JSON_SCHEMA_VALUE: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sheet: { type: 'string' },
    headerRow: { type: 'number', minimum: 1, description: '1-based, default 1' },
    column: { oneOf: [{ type: 'number' }, { type: 'string' }] },
    copyAll: { type: 'boolean', description: 'Appends the whole sheet to every output file' },
    whole: {
      type: 'boolean',
      description: 'Writes the sheet whole into one output file named after the sheet',
    },
  },
  required: ['sheet'],
}

const PLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    source: { type: 'string', description: 'Project-relative .xlsx path, or an absolute path anywhere on this computer' },
    filePrefix: {
      type: 'string',
      description: 'Output file-name prefix, at most 80 characters, no / or \\',
    },
    by: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            mode: { const: 'sheet' },
            sheets: { type: 'array', items: { type: 'string' }, description: 'Default: every sheet' },
          },
          required: ['mode'],
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            mode: { const: 'column' },
            sheet: { type: 'string' },
            column: {
              oneOf: [{ type: 'number' }, { type: 'string' }],
              description: '0-based column index, or the exact header text after trimming',
            },
          },
          required: ['mode', 'sheet', 'column'],
        },
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            mode: { const: 'rules' },
            rules: { type: 'array', items: RULE_JSON_SCHEMA_VALUE, minItems: 1, maxItems: 50 },
          },
          required: ['mode', 'rules'],
        },
      ],
    },
  },
  required: ['source', 'by'],
}

const PLAN_SHAPE =
  'Plan shape: {"source": string (.xlsx path relative to the workspace, or an absolute path), ' +
  '"filePrefix"?: string (output name prefix, at most 80 characters, no / or \\), "by": ' +
  '{"mode": "sheet", "sheets"?: string[] (default: every sheet)} or ' +
  '{"mode": "column", "sheet": string, "column": number | string (0-based column index, or the exact header text after trimming)} or ' +
  '{"mode": "rules", "rules": [{"sheet": string, "headerRow"?: number (1-based, default 1), "column"?: number | string, "copyAll"?: boolean, "whole"?: boolean}]}. ' +
  'A copyAll rule appends the whole sheet to every output file and must not carry headerRow or column. ' +
  'A whole rule writes the sheet whole into one output file named after the sheet and must not carry headerRow (other than 1), column or copyAll; ' +
  'a sheet may appear in at most one whole or column rule.'

const ERROR_CODES =
  'Error codes: INVALID_PLAN (the plan violates the shape above; details.path names the first offending field), ' +
  'UNSUPPORTED_FILE (extension is not .xlsx, or the file is encrypted), NOT_FOUND (the file does not exist), ' +
  'PATH_OUTSIDE_ROOT (a relative path resolves outside the workspace), FILE_TOO_LARGE (the source exceeds 200 MiB), ' +
  'NOT_A_WORKBOOK (the file is not a zip containing xl/workbook.xml), ' +
  'ROW_LIMIT_EXCEEDED (a sheet to split has more than 500000 data rows), ' +
  'UNKNOWN_SHEET (a plan sheet name does not exist), UNKNOWN_COLUMN (the column index is beyond the header row, or no header text matches), ' +
  'AMBIGUOUS_COLUMN (the header text matches several columns), DUPLICATE_RULE (two whole or column rules for the same sheet), ' +
  'NO_SPLIT_RULES (rules without a whole or column rule), SPLIT_FAILED (a write-phase I/O failure; outputs are undone), ' +
  'SPLIT_CANCELLED (the call was cancelled; outputs are undone).'

const ANALYZE_DESCRIPTION =
  'Analyze an .xlsx workbook in the workspace or anywhere on this computer (relative or absolute path): every sheet in workbook order with the header row ' +
  '(row 1) cells as { index, header } columns, empty headers included. Use it first to learn sheet ' +
  'names and header columns for a split plan. Returns { source, sheets: [{ name, columns }] }. ' +
  ERROR_CODES

const ESTIMATE_DESCRIPTION =
  'Preview a split of an .xlsx workbook without writing anything: returns ' +
  '{ fileCount, files: [{ name, sheetCount, rows }], truncated } with at most 500 files listed and ' +
  'truncated true beyond that. ' +
  PLAN_SHAPE +
  ' ' +
  ERROR_CODES

const SPLIT_DESCRIPTION =
  'Split an .xlsx workbook into several .xlsx files by sheet, by the values of one column, or by ' +
  'rules, preserving the source formatting; source and outputDir may be relative or absolute; same-named output files are replaced, and a failure or ' +
  'cancellation undoes the whole write phase. Returns { outputDir, fileCount, files }. ' +
  PLAN_SHAPE +
  ' ' +
  ERROR_CODES

const BROWSE_DESCRIPTION =
  'List workspace files for the wizard: kind "workbook" (default) recursively lists .xlsx files ' +
  'under path, kind "directory" lists its direct child directories. Entries are ' +
  '{ path, kind: "file" | "directory", size? }; dot-prefixed entries and node_modules are skipped, ' +
  'at most 500 entries and 8 levels deep, paths default to ".". ' +
  ERROR_CODES

/** The App binding in the preferred `_meta.ui` shape plus the legacy flat key. */
function uiMeta(visibility?: readonly ['app']): Record<string, unknown> {
  const ui: Record<string, unknown> = { resourceUri: EXCEL_RESOURCE_URI }
  if (visibility !== undefined) ui['visibility'] = visibility
  return { ui, 'ui/resourceUri': EXCEL_RESOURCE_URI }
}

const PLAN_INPUT_SCHEMA: ExcelToolInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { plan: PLAN_JSON_SCHEMA },
  required: ['plan'],
}

/** The four tools, in registration order (specs/excel 接口 table). */
export const TOOL_DEFINITIONS: readonly ExcelToolDefinition[] = [
  {
    name: 'analyze',
    description: ANALYZE_DESCRIPTION,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Project-relative .xlsx path, or an absolute path anywhere on this computer' },
      },
      required: ['path'],
    },
    meta: uiMeta(),
  },
  {
    name: 'estimate',
    description: ESTIMATE_DESCRIPTION,
    annotations: { readOnlyHint: true },
    inputSchema: PLAN_INPUT_SCHEMA,
    meta: uiMeta(),
  },
  {
    name: 'split',
    description: SPLIT_DESCRIPTION,
    annotations: { destructiveHint: true, timeoutHint: 300000 },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        plan: PLAN_JSON_SCHEMA,
        outputDir: {
          type: 'string',
          description: 'Output directory, project-relative or absolute; defaults to <source dir>/split/<source base>/',
        },
      },
      required: ['plan'],
    },
    meta: uiMeta(),
  },
  {
    name: 'browse',
    description: BROWSE_DESCRIPTION,
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Workspace-relative directory; defaults to "."' },
        kind: { enum: ['workbook', 'directory'], description: 'Defaults to "workbook"' },
      },
    },
    meta: uiMeta(['app']),
  },
]
