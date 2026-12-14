/**
 * Tool-call handling of the built-in `excel` server (specs/excel/SPEC.md
 * 服务器/错误码, card R6.3b): strict argument envelopes before the engine,
 * the workspace guard, the four tool dispatches and the error answer shape.
 * Split out of `excel-server.ts` for the file-size rule.
 *
 * 〔2026-12-12 修订 · 卡 R9.9〕a path argument may be absolute (specs/excel
 * R1 修订): it then brings its own filesystem root and needs no workspace;
 * the engine still receives a root plus a `/`-separated path, and the answer
 * spells every path back the way the caller did.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  addressPath,
  analyzeWorkbook,
  browseWorkspace,
  defaultOutputDir,
  displayPath,
  estimateFromPlan,
  ExcelError,
  planSplit,
  runSplit,
  lexicalPath,
  type AddressedPath,
  type BrowseOptions,
} from '@infinia/v2-agent'
import { z } from 'zod'

import { messageOf } from '../types.js'
import {
  ANALYZE_ARGUMENTS,
  BROWSE_ARGUMENTS,
  ESTIMATE_ARGUMENTS,
  SPLIT_ARGUMENTS,
  type ExcelToolName,
} from './excel-tools.js'
import type { ExcelBuiltinOptions } from './excel-server.js'

/** The engine's message for a missing workspace (cards R6.2a/R6.2b). */
const WORKSPACE_UNAVAILABLE_MESSAGE = 'the session has no workspace to split in'

function textBlock(text: string): { type: 'text'; text: string } {
  return { type: 'text', text }
}

/** First problem path of a failed argument parse: dotted, key-named. */
function problemPath(issue: z.core.$ZodIssue | undefined): string {
  if (issue === undefined) return ''
  if (issue.path.length > 0) return issue.path.map((segment) => String(segment)).join('.')
  if (issue.code === 'unrecognized_keys' && issue.keys.length > 0) {
    const first = issue.keys[0]
    return first === undefined ? '' : String(first)
  }
  return ''
}

function parseArguments<T extends Record<string, unknown>>(
  schema: z.ZodType<T>,
  rawArguments: Record<string, unknown>,
  tool: ExcelToolName,
): T {
  const parsed = schema.safeParse(rawArguments)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = problemPath(issue)
    const message = issue === undefined ? 'invalid arguments' : issue.message
    throw new ExcelError(
      'INVALID_PLAN',
      `invalid arguments for '${tool}': ${message}`,
      path === '' ? undefined : { path },
    )
  }
  return parsed.data
}

/** R32: an empty workspace root answers the engine's WORKSPACE_UNAVAILABLE. */
function assertWorkspace(workspaceRoot: string): void {
  if (workspaceRoot === '') {
    throw new ExcelError('WORKSPACE_UNAVAILABLE', WORKSPACE_UNAVAILABLE_MESSAGE)
  }
}

/**
 * The engine root a path argument lives under (R1 修订): an absolute path
 * brings the root of its own filesystem and needs no workspace; a relative
 * one is read under the call's workspace (R32a).
 */
async function rootOf(options: ExcelBuiltinOptions, sessionId: string | null, address: AddressedPath): Promise<string> {
  if (address.absolute) return address.root
  const workspaceRoot = await options.resolveWorkspaceRoot(sessionId)
  assertWorkspace(workspaceRoot)
  return workspaceRoot
}

/**
 * The default output directory of R3, spelled like the source: derived from
 * the source as the caller wrote it, not from the port's normalised spelling
 * (which resolves symbolic links the caller never mentioned). No trailing
 * separator, like the split answer; `estimate` adds one back.
 */
function defaultTargetOf(source: AddressedPath): string {
  return displayPath(source, lexicalPath(defaultOutputDir(source.path)))
}

/** The plan with an absolute `source` rewritten to its engine path, and that source's address. */
function addressPlan(plan: Record<string, unknown>): { plan: Record<string, unknown>; source: AddressedPath } {
  const raw = plan['source']
  if (typeof raw !== 'string') return { plan, source: addressPath('') }
  const source = addressPath(raw)
  return source.absolute ? { plan: { ...plan, source: source.path }, source } : { plan, source }
}

/**
 * The engine names a source the way it addresses it — relative to the root it
 * was given. A caller who spelled the source absolutely gets that spelling
 * back in the message.
 */
function restated(error: unknown, engine: string, spelled: string): unknown {
  if (engine === spelled || !(error instanceof ExcelError) || !error.message.includes(engine)) return error
  return new ExcelError(error.code, error.message.replace(engine, spelled), error.details)
}

/**
 * The English message on its own. A port error bakes `${code}: ` into its
 * own message, and the answer carries the code apart — so the code appears
 * once (specs/excel 接口 error format, E19).
 */
function bareMessageOf(error: unknown, code: string): string {
  const message = messageOf(error)
  const thrown =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  const prefixes = thrown === '' || thrown === code ? [code] : [code, thrown]
  for (const prefix of prefixes) {
    if (message.startsWith(`${prefix}: `)) return message.slice(prefix.length + 2)
  }
  return message
}

/** The spec's error answer: `<CODE>: <English message>` + structured error. */
function errorResult(error: unknown): CallToolResult {
  const code = errorCodeOf(error)
  const message = bareMessageOf(error, code)
  const details = error instanceof ExcelError && error.details !== undefined ? error.details : undefined
  return {
    isError: true,
    content: [textBlock(`${code}: ${message}`)],
    structuredContent: {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
      },
    },
  }
}

/**
 * ExcelErrors answer with their own code; the port's NOT_FOUND /
 * PATH_OUTSIDE_ROOT / PATH_CYCLE map onto the same engine codes; anything
 * else is an unexpected throw answering the generic INTERNAL_ERROR — never a
 * protocol-level error for these cases (specs/excel 接口 notes, R6.3b).
 */
function errorCodeOf(error: unknown): string {
  if (error instanceof ExcelError) return error.code
  const raw =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : ''
  if (raw === 'NOT_FOUND' || raw === 'PATH_OUTSIDE_ROOT') return raw
  if (raw === 'PATH_CYCLE') return 'PATH_OUTSIDE_ROOT'
  return 'INTERNAL_ERROR'
}

function successResult(summary: string, structuredContent: Record<string, unknown>): CallToolResult {
  return {
    content: [textBlock(summary), textBlock(JSON.stringify(structuredContent))],
    structuredContent,
  }
}

async function analyzeDone(
  options: ExcelBuiltinOptions,
  root: string,
  source: AddressedPath,
  spelled: string,
): Promise<CallToolResult> {
  const result = await analyzeWorkbook(options.fs, root, source.path)
  const sheets = result.sheets.map((sheet) => ({
    name: sheet.name,
    columns: sheet.columns.map((column) => ({ index: column.index, header: column.header })),
  }))
  const summary = `Workbook ${spelled} has ${sheets.length} sheets: ${sheets
    .map((sheet) => sheet.name)
    .join(', ')}`
  return successResult(summary, { source: spelled, sheets })
}

async function estimateDone(
  options: ExcelBuiltinOptions,
  root: string,
  plan: Record<string, unknown>,
  source: AddressedPath,
): Promise<CallToolResult> {
  const planned = await planSplit(options.fs, root, plan)
  const estimate = estimateFromPlan(planned)
  // The default directory sits beside the source, spelled like the source
  // and, as always in this summary, with its trailing separator.
  const target = `${defaultTargetOf(source)}/`
  const summary = `The split would write ${estimate.fileCount} files to ${target}`
  return successResult(summary, {
    fileCount: estimate.fileCount,
    files: estimate.files,
    truncated: estimate.truncated,
  })
}

async function splitDone(
  options: ExcelBuiltinOptions,
  sourceRoot: string,
  plan: Record<string, unknown>,
  source: AddressedPath,
  outputDir: string | undefined,
  outputRoot: string,
  signal: AbortSignal,
): Promise<CallToolResult> {
  // The output directory is spelled like itself when given, like the source
  // (beside which it defaults) when not.
  const outputAddress = outputDir === undefined ? source : addressPath(outputDir)
  // A cancelled call stops and undoes the write phase (R18).
  const result = await runSplit(options.fs, sourceRoot, plan, {
    ...(outputDir === undefined ? {} : { outputDir: outputAddress.path, outputRoot }),
    signal,
  })
  // The engine normalises the default directory against the real file
  // system; the caller hears the spelling of the source it named.
  const spelled = outputDir === undefined ? defaultTargetOf(source) : displayPath(outputAddress, result.outputDir)
  const summary = `Wrote ${result.fileCount} files to ${spelled}`
  return successResult(summary, {
    outputDir: spelled,
    fileCount: result.fileCount,
    files: result.files,
  })
}

async function browseDone(
  options: ExcelBuiltinOptions,
  workspaceRoot: string,
  path: string | undefined,
  kind: 'workbook' | 'directory' | undefined,
): Promise<CallToolResult> {
  const browseOptions: BrowseOptions = {}
  if (path !== undefined) browseOptions.path = path
  if (kind !== undefined) browseOptions.kind = kind
  const result = await browseWorkspace(options.fs, workspaceRoot, browseOptions)
  const noun = kind === 'directory' ? 'directories' : 'workbooks'
  const summary = `Found ${result.entries.length} ${noun} under ${path ?? '.'}`
  return successResult(summary, { entries: result.entries })
}

/** Validate, resolve the roots, dispatch to the engine; never throws. */
export async function runTool(
  name: ExcelToolName,
  rawArguments: Record<string, unknown>,
  options: ExcelBuiltinOptions,
  signal: AbortSignal,
  sessionId: string | null,
): Promise<CallToolResult> {
  // The source as the engine sees it and as the caller spelled it, for the
  // error messages of this call.
  let engineSource: string | null = null
  let spelledSource: string | null = null
  try {
    switch (name) {
      case 'analyze': {
        const args = parseArguments(ANALYZE_ARGUMENTS, rawArguments, name)
        const source = addressPath(args.path)
        engineSource = source.path
        spelledSource = args.path
        // R32a: a relative source resolves its workspace once per call, after
        // the argument parse so argument errors still win, before the engine.
        const root = await rootOf(options, sessionId, source)
        return await analyzeDone(options, root, source, args.path)
      }
      case 'estimate': {
        const args = parseArguments(ESTIMATE_ARGUMENTS, rawArguments, name)
        const { plan, source } = addressPlan(args.plan)
        engineSource = source.path
        spelledSource = typeof args.plan['source'] === 'string' ? args.plan['source'] : null
        const root = await rootOf(options, sessionId, source)
        return await estimateDone(options, root, plan, source)
      }
      case 'split': {
        const args = parseArguments(SPLIT_ARGUMENTS, rawArguments, name)
        const { plan, source } = addressPlan(args.plan)
        engineSource = source.path
        spelledSource = typeof args.plan['source'] === 'string' ? args.plan['source'] : null
        const sourceRoot = await rootOf(options, sessionId, source)
        // R1 修订: an explicit relative output directory needs the workspace;
        // the default one sits beside the source under its own root.
        const outputRoot =
          args.outputDir === undefined ? sourceRoot : await rootOf(options, sessionId, addressPath(args.outputDir))
        return await splitDone(options, sourceRoot, plan, source, args.outputDir, outputRoot, signal)
      }
      case 'browse': {
        const args = parseArguments(BROWSE_ARGUMENTS, rawArguments, name)
        const workspaceRoot = await options.resolveWorkspaceRoot(sessionId)
        assertWorkspace(workspaceRoot)
        return await browseDone(options, workspaceRoot, args.path, args.kind)
      }
    }
  } catch (error) {
    // An absolute source is named by its full path, the way the caller did.
    const restatedError =
      engineSource !== null && spelledSource !== null ? restated(error, engineSource, spelledSource) : error
    return errorResult(restatedError)
  }
}
