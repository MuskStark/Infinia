import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../../types.js'
import { splitLines } from '../internal/diff.js'
import { asRecord, clampInt, resolvePath, toToolResult, toolError, toolOutput } from '../internal/paths.js'

/**
 * search (card R1.9, specs/tools/builtin.md): case-insensitive literal
 * substring search across workspace text files. Matching itself is the pure
 * `lineMatches` function run over text pulled from `FsPort.readFile`; file
 * discovery recurses through `FsPort.listDir`. Results sort by path, then
 * line number, and are cut to `maxResults` with a `truncated` flag.
 */

/** Query length bounds (builtin.md: 1–256 characters). */
const MAX_QUERY_LENGTH = 256
/** maxResults bounds (builtin.md: 1–200, out-of-range takes the boundary). */
const MAX_RESULTS = 200
/** Files the scan reads at most; past it the result is marked truncated. */
const MAX_SCANNED_FILES = 5000
/** Matches kept at most, well past `MAX_RESULTS`; past it the scan stops. */
const MAX_COLLECTED = 2000
/** Directory levels followed below the search root. */
const MAX_DEPTH = 32
/** Never read: version control, dependencies and build output. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['.git', 'node_modules', '.hg', '.svn', 'dist', 'build', '.next', '.cache'])
/** Snippet cap (builtin.md: >240 characters → first 239 + '…'). */
const MAX_SNIPPET_LENGTH = 240

export const searchInputSchema = z.strictObject({
  /** Literal query substring; 1–256 characters. */
  query: z.string().min(1).max(MAX_QUERY_LENGTH),
  /** Scope: a directory or a single file; defaults to the workspace root. */
  path: z.string().optional(),
  /** Filename filter, e.g. `"*.ts"`; `*` is the only wildcard. */
  glob: z.string().optional(),
  /** Hit cap; clamped into 1–200 (builtin.md 超界取边界值). */
  maxResults: z.number().int().default(100),
})

export type SearchInput = z.infer<typeof searchInputSchema>

/** Wrong-field-name spellings for the query, renamed before validation (SPEC.md R19). */
const SEARCH_ALIASES = { pattern: 'query', regex: 'query' } as const

/** One hit (builtin.md): 1-based line number plus the original line as snippet. */
export interface SearchMatch {
  path: string
  line: number
  snippet: string
}

export interface MatchOptions {
  /** Default false: builtin.md specifies a case-insensitive search. */
  caseSensitive?: boolean
}

/** Pure literal-substring test for one line — no I/O, trivially table-testable. */
export function lineMatches(line: string, query: string, options?: MatchOptions): boolean {
  if (options?.caseSensitive === true) return line.includes(query)
  return line.toLowerCase().includes(query.toLowerCase())
}

/** `*` wildcard → name predicate; everything else is matched literally. */
function globMatcher(glob: string): (name: string) => boolean {
  const pattern = glob
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  const regex = new RegExp(`^${pattern}$`)
  return (name) => regex.test(name)
}

/** Snippet clip: past 240 characters keep 239 and append the ellipsis marker. */
function clipSnippet(line: string): string {
  const characters = Array.from(line)
  if (characters.length <= MAX_SNIPPET_LENGTH) return line
  return characters.slice(0, MAX_SNIPPET_LENGTH - 1).join('') + '…'
}

function byPathThenLine(a: SearchMatch, b: SearchMatch): number {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1
  return a.line - b.line
}

async function executeSearch(input: SearchInput, ctx: ToolContext): Promise<ToolResult> {
  const scopeRaw = input.path ?? '.'
  const resolved = await resolvePath(ctx, scopeRaw)
  if ('ok' in resolved) return resolved

  let scopeKind: 'file' | 'directory'
  try {
    const stat = await ctx.ports.fs.stat(resolved.root, resolved.path)
    if (stat === null) return toolError('PATH_NOT_FOUND', `search scope does not exist: ${scopeRaw}`)
    scopeKind = stat.kind === 'file' ? 'file' : 'directory'
  } catch (error) {
    const mapped = toToolResult(error, scopeRaw, { code: 'PATH_NOT_FOUND', noun: 'path' })
    if (mapped !== undefined) return mapped
    throw error
  }

  const limit = clampInt(input.maxResults, 1, MAX_RESULTS)
  const matchesFile = input.glob === undefined ? () => true : globMatcher(input.glob)
  const matches: SearchMatch[] = []
  // The scan is bounded however large the tree is: a cap on files read, on
  // matches kept (well past what is returned) and on depth, and the version
  // control and dependency folders are never read.
  let scanned = 0
  let capped = false
  const exhausted = (): boolean => scanned >= MAX_SCANNED_FILES || matches.length >= MAX_COLLECTED

  const scanFile = async (rel: string): Promise<void> => {
    if (exhausted()) {
      capped = true
      return
    }
    scanned += 1
    const read = await ctx.ports.fs.readFile(resolved.root, rel)
    if (read.binary) return
    const lines = splitLines(read.content)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      if (!lineMatches(line, input.query)) continue
      if (matches.length >= MAX_COLLECTED) {
        capped = true
        break
      }
      matches.push({ path: rel, line: index + 1, snippet: clipSnippet(line) })
    }
  }

  const walk = async (rel: string, depth: number): Promise<void> => {
    const children = await ctx.ports.fs.listDir(resolved.root, rel)
    for (const child of children) {
      if (exhausted()) {
        capped = true
        return
      }
      const childRel = rel === '.' ? child.name : `${rel}/${child.name}`
      if (child.kind === 'directory') {
        if (SKIPPED_DIRECTORIES.has(child.name)) continue
        if (depth >= MAX_DEPTH) {
          capped = true
          continue
        }
        await walk(childRel, depth + 1)
      }
      if (child.kind === 'file' && matchesFile(child.name)) await scanFile(childRel)
    }
  }

  try {
    if (scopeKind === 'file') await scanFile(resolved.path)
    else await walk(resolved.path, 0)
  } catch (error) {
    const mapped = toToolResult(error, scopeRaw, { code: 'PATH_NOT_FOUND', noun: 'path' })
    if (mapped !== undefined) return mapped
    throw error
  }

  matches.sort(byPathThenLine)
  const truncated = matches.length > limit || capped
  return toolOutput({
    query: input.query,
    matches: truncated ? matches.slice(0, limit) : matches,
    truncated,
  })
}

/** Summary query display: over 108 characters is cut with an ellipsis (S-02 E14). */
function clipQuery(query: string): string {
  return query.length > 108 ? `${query.slice(0, 108)}...` : query
}

/**
 * The search tool: capability read+workspace (builtin.md 清单, plan §3.4
 * 判定表 row `read workspace`).
 */
export function createSearchTool(): Tool<SearchInput> {
  return {
    name: 'search',
    description:
      'Case-insensitive literal substring search across workspace text files, returning path, line and snippet hits.',
    inputSchema: searchInputSchema,
    aliases: SEARCH_ALIASES,
    capability: { effect: 'read', scope: 'workspace' },
    concurrentSafe: () => true,
    execute: executeSearch,
    target: (input) => input.query,
    summarize: (output) => {
      const record = asRecord(output)
      const query = typeof record.query === 'string' ? record.query : ''
      const list = Array.isArray(record.matches) ? record.matches : []
      return `searched "${clipQuery(query)}" (${list.length} matches)`
    },
  }
}
