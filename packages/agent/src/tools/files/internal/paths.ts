import type { ToolContext, ToolResult } from '../../types.js'

/**
 * Shared path handling for the built-in file tools (card R1.9, spec S-02 R8):
 * every path argument is normalized through `FsPort.normalize` against an
 * authorized root before any use, and port failures are mapped onto the
 * tool error codes of specs/tools/builtin.md. Pure computation only — the
 * port is the single I/O seam.
 */

/** A path argument resolved against one authorized root. */
export interface ResolvedPath {
  /** The authorized root the path was normalized against. */
  root: string
  /** Canonical root-relative path (`'.'` for the root itself). */
  path: string
}

/** The raw path an invocation carried, for error messages (S-02 R8/E11). */
export interface RawPath {
  path: string
}

/** Build a failed `ToolResult` with an UPPER_SNAKE code (S-02 R13). */
export function toolError(code: string, message: string): ToolResult {
  return { ok: false, error: { code, message } }
}

/** Successful `ToolResult` shorthand. */
export function toolOutput(output: unknown): ToolResult {
  return { ok: true, output }
}

const encoder = new TextEncoder()

/** UTF-8 byte length of a string (builtin.md byte budgets are in bytes). */
export function byteLength(text: string): number {
  return encoder.encode(text).byteLength
}

/** View an unknown value as a record for `summarize` narrowing (S-02 R9). */
export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** The port-style `code` property of an error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Thrown when a path normalizes under no authorized root (S-02 R8). The
 * message carries the raw path, as PATH_OUTSIDE requires.
 */
export class PathOutsideError extends Error {
  readonly code = 'PATH_OUTSIDE'
  readonly rawPath: string

  constructor(rawPath: string) {
    super(`path is outside the authorized roots: ${rawPath}`)
    this.name = 'PathOutsideError'
    this.rawPath = rawPath
  }
}

/**
 * Normalize `rawPath` against the authorized roots — the workspace root
 * first, then each granted file reference (S-02 概念 "authorized roots").
 * A root rejects only out-of-root resolutions; the next root gets a turn.
 */
export async function resolveAuthorized(ctx: ToolContext, rawPath: string): Promise<ResolvedPath> {
  for (const root of [ctx.workspaceRoot, ...ctx.grantedPaths]) {
    try {
      return { root, path: await ctx.ports.fs.normalize(root, rawPath) }
    } catch (error) {
      if (portCodeOf(error) !== 'PATH_OUTSIDE_ROOT') throw error
    }
  }
  throw new PathOutsideError(rawPath)
}

/** Run `resolveAuthorized` and collapse its failure into a PATH_OUTSIDE result. */
export async function resolvePath(ctx: ToolContext, rawPath: string): Promise<ResolvedPath | ToolResult> {
  try {
    return await resolveAuthorized(ctx, rawPath)
  } catch (error) {
    if (error instanceof PathOutsideError) return toolError(error.code, error.message)
    throw error
  }
}

/** Wording for the per-tool "missing path" mapping (builtin.md codes). */
export interface NotFoundWords {
  /** Tool error code for a missing path (FILE_NOT_FOUND / DIR_NOT_FOUND / PATH_NOT_FOUND). */
  code: string
  /** Noun used in the English developer message. */
  noun: string
}

/**
 * Map a port failure onto the file tools' error codes (builtin.md): escapes
 * and symlink cycles become PATH_OUTSIDE, un-normalizable paths become
 * INVALID_INPUT, missing paths take the caller's code, directories where a
 * file was required become PATH_NOT_A_FILE, and a sandbox-pruned port's
 * refusal becomes PERMISSION_DENIED (plan §3.5 — the runner's denied-call
 * code, S-02 E5). Returns `undefined` for anything else so unexpected port
 * failures still crash loudly (S-02 R12).
 */
export function toToolResult(error: unknown, rawPath: string, notFound: NotFoundWords): ToolResult | undefined {
  switch (portCodeOf(error)) {
    case 'PATH_OUTSIDE_ROOT':
    case 'PATH_CYCLE':
      return toolError('PATH_OUTSIDE', `path is outside the authorized roots: ${rawPath}`)
    case 'PATH_INVALID':
      return toolError('INVALID_INPUT', `path cannot be normalized: ${rawPath}`)
    case 'NOT_FOUND':
      return toolError(notFound.code, `no such ${notFound.noun}: ${rawPath}`)
    case 'IS_DIRECTORY':
      return toolError('PATH_NOT_A_FILE', `not a file: ${rawPath}`)
    case 'PERMISSION_DENIED':
      return toolError('PERMISSION_DENIED', `permission denied by the sandbox ports: ${rawPath}`)
    default:
      return undefined
  }
}

/** Clamp an integer into `[min, max]` (builtin.md: out-of-range takes the boundary). */
export function clampInt(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
