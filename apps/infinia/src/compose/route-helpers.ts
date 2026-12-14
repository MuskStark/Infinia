import type { RouteWiring } from './routes.js'

export function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

/** `name` is the directory's basename (S-15 Workspace.name; specs/projects R10). */
export function basenameOf(directory: string): string {
  const trimmed = directory.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return trimmed.slice(cut + 1)
}

/**
 * specs/projects R10 (card P2): the effective root behind a `?sessionId=`
 * route parameter — the owning project's directory when the session has one,
 * otherwise `undefined` (the operation keeps its host-level binding).
 * Unknown ids raise SESSION_NOT_FOUND (the projects service maps to 404).
 */
export async function sessionRootOf(
  wiring: RouteWiring,
  sessionId: string | undefined,
): Promise<string | undefined> {
  if (sessionId === undefined) return undefined
  const resolved = await wiring.projects.resolveWorkspaceRoot(sessionId)
  return resolved.kind === 'project' ? resolved.directory : undefined
}
