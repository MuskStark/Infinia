/**
 * Path spellings of the excel domain (specs/excel R1 修订 / R37, card R9.9):
 * a path argument is either project-relative — resolved against the call's
 * workspace — or absolute. An absolute path is addressed through the SAME
 * port, under the root of its own filesystem, so the engine keeps receiving
 * what it always did: a root plus a `/`-separated relative path. This module
 * also names the per-call rule the permission decision uses: a call reaches
 * outside the workspace as soon as one of its paths is absolute.
 */

/** How a path argument is addressed (R1 修订). */
export type AddressedPath =
  | { readonly absolute: false; readonly path: string }
  | { readonly absolute: true; readonly root: string; readonly path: string }

/** True for `/a/b`, `C:\a\b` and `C:/a/b`; `~`, UNC, `C:relative` and `\rooted` are not. */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)
}

/** The filesystem root an absolute path starts with: `/`, `C:\` or `C:/`. */
export function absoluteRoot(path: string): string {
  return path.startsWith('/') ? '/' : path.slice(0, 3)
}

/**
 * Address a path argument. A relative path is kept as written; an absolute
 * one becomes its filesystem root plus the `/`-separated path under it.
 */
export function addressPath(path: string): AddressedPath {
  if (!isAbsolutePath(path)) return { absolute: false, path }
  const root = absoluteRoot(path)
  return { absolute: true, root, path: path.slice(root.length).replace(/\\/g, '/') }
}

/** An engine path under the address, spelled the way the caller spelled the address. */
export function displayPath(address: AddressedPath, enginePath: string): string {
  if (!address.absolute) return enginePath
  return address.root.endsWith('/') ? `${address.root}${enginePath}` : `${address.root}${enginePath.replace(/\//g, '\\')}`
}

/**
 * A `/`-separated path with its `.` and empty segments dropped and `..`
 * resolved lexically (never above the start) — a spelling, not a location:
 * symbolic links are left alone, so the caller's own directories are kept.
 */
export function lexicalPath(path: string): string {
  const segments: string[] = []
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return segments.join('/')
}

/** True for a plain JSON object (the arguments of a tool call). */
function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * The path arguments of one call, in a stable order; absent or non-string
 * fields are `undefined`. `browse` takes only workspace-relative paths, so it
 * contributes none.
 */
export function pathArgumentsOf(tool: string, args: unknown): Array<string | undefined> {
  const fields = recordOf(args)
  if (fields === null) return []
  const plan = recordOf(fields['plan'])
  switch (tool) {
    case 'analyze':
      return [stringOf(fields['path'])]
    case 'estimate':
      return [stringOf(plan?.['source'])]
    case 'split':
      return [stringOf(plan?.['source']), stringOf(fields['outputDir'])]
    default:
      return []
  }
}

/**
 * The builtin's `reachesOutside` declaration (S-07 R11 修订): whether THIS
 * call touches the computer beyond the workspace, i.e. one of its paths is
 * absolute. Such a call is judged with scope `outside`.
 */
export function callReachesOutside(tool: string, args: unknown): boolean {
  return pathArgumentsOf(tool, args).some((path) => path !== undefined && isAbsolutePath(path))
}
