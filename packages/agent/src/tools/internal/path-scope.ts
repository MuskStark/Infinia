import type { FsPort } from '@infinia/v2-protocol'

import type { Capability } from '../../permission/index.js'

/**
 * Path-scope judgement for the permission decision (specs/projects R4/E6,
 * card P2): a file-tool target is judged `outside` when it does not normalize
 * inside the SESSION's own workspace root — the same containment the file
 * tools later enforce through `resolveAuthorized` (S-02 R8). Pure helpers +
 * the injected `FsPort` probe; no I/O beyond the port's `normalize`.
 */

/**
 * The raw path-bearing input fields per file tool (specs/tools/builtin.md
 * 清单): the permission probe reads exactly these, so the decision key and
 * the tool's own resolution can never drift apart. Tools not listed here
 * (apply-patch validates its own segments, run-command is judged by the
 * command policy) keep their static capability.
 */
const PATH_INPUT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'read-file': ['path'],
  'write-file': ['path'],
  'edit-file': ['path'],
  'list-dir': ['dir'],
  search: ['path'],
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The raw path arguments `toolName` declares that are present in `input`,
 * in declaration order (empty for tools without path inputs).
 */
export function rawPathTargetsOf(toolName: string, input: unknown): readonly string[] {
  const fields = PATH_INPUT_FIELDS[toolName]
  if (fields === undefined || !isRecord(input)) return []
  const raws: string[] = []
  for (const field of fields) {
    const value = input[field]
    if (typeof value === 'string' && value !== '') raws.push(value)
  }
  return raws
}

/** The `code` property of a port error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Whether every one of `raws` fails to normalize inside `root` (the escapes
 * the fs port reports as PATH_OUTSIDE_ROOT/PATH_CYCLE). Port failures of any
 * other kind read as "not proven outside" — the tool then surfaces its own
 * structured error exactly as it does today. Empty `raws` is not outside.
 */
export async function resolvesOutsideRoot(args: {
  fs: FsPort
  root: string
  raws: readonly string[]
}): Promise<boolean> {
  if (args.raws.length === 0) return false
  let outside = false
  for (const raw of args.raws) {
    try {
      await args.fs.normalize(args.root, raw)
      return false
    } catch (error) {
      const code = portCodeOf(error)
      if (code === 'PATH_OUTSIDE_ROOT' || code === 'PATH_CYCLE') outside = true
      else return false
    }
  }
  return outside
}

/** Lexical (symlink-free) absolute form of `raw` resolved against `root`. */
export function lexicalAbsolute(root: string, raw: string): string {
  const joined = `${raw.startsWith('/') ? '' : `${root}/`}${raw}`
  const segments: string[] = []
  for (const segment of joined.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return `/${segments.join('/')}`
}

/** The parent directory of an absolute path (`'/'` for top-level entries). */
export function parentDirectoryOf(absolute: string): string {
  const cut = absolute.lastIndexOf('/')
  return cut <= 0 ? '/' : absolute.slice(0, cut)
}

/**
 * Sync applicability probe of the R4/E6 widening: returns the raw targets
 * whose containment must be checked, or `null` when the call keeps its
 * static capability — tools without path inputs, non-read/write effects,
 * outside-scoped tools and unbound roots pay nothing here, so the R16/R11
 * synchronous fast path (ask-user, todo, …) stays synchronous.
 */
export function outsideProbeTargets(args: {
  toolName: string
  input: unknown
  capability: Capability
  root: string
}): readonly string[] | null {
  if (args.capability.scope !== 'workspace') return null
  if (args.capability.effect !== 'read' && args.capability.effect !== 'write') return null
  if (args.root === '') return null
  const raws = rawPathTargetsOf(args.toolName, args.input)
  return raws.length > 0 ? raws : null
}

/**
 * The widened capability and granted roots of one outside call (specs/
 * projects R4/E6, card P2): the call is judged `outside` (decision table)
 * and the target's parent directory becomes a granted root so an approved
 * call can execute at the approved location.
 */
export function widenedOutside(
  capability: Capability,
  root: string,
  raws: readonly string[],
): { capability: Capability; grantedRoots: readonly string[] } {
  return {
    capability: { ...capability, scope: 'outside' },
    grantedRoots: raws.map((raw) => parentDirectoryOf(lexicalAbsolute(root, raw))),
  }
}
