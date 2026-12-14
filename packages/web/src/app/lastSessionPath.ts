// The last session path the main shell had open (specs/web/SPEC.md §9.4
// launch behaviour, R142 〔2026-12-13 补 · 代码审查〕): persisted to
// localStorage so the next launch with the「打开上次关闭的会话」setting can
// reopen it. Deliberately NOT the settings 返回 path (`returnPath.ts`,
// sessionStorage, per window) — that one answers "where was I before
// settings"; this one answers "what was the last open conversation" and
// must survive the window.
//
// Only `/sessions/<id>` paths are stored; leaving a session (new-session
// page, settings, workflows…) clears the record, so an in-app delete or
// archive can never leave a stale target. localStorage is per origin and
// shared by both windows, which is what the launch decision wants.

const KEY = 'infinia.last-session-path'

const SESSION_PATH = /^\/sessions\/.+$/

/** Records the open session's path; a non-session path clears the record. */
export function rememberLastSessionPath(pathname: string, search: string): void {
  try {
    if (SESSION_PATH.test(pathname)) localStorage.setItem(KEY, `${pathname}${search ?? ''}`)
    else localStorage.removeItem(KEY)
  } catch {
    // Storage unavailable (privacy mode, quota): the launch falls back to `/`.
  }
}

/** The stored `/sessions/…` href, or `null` when there is none. */
export function lastSessionPath(): string | null {
  try {
    const value = localStorage.getItem(KEY)
    if (value === null || !SESSION_PATH.test(value)) return null
    return value
  } catch {
    return null
  }
}

/** Test isolation. */
export function resetLastSessionPathForTests(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Ignore: nothing to reset without storage.
  }
}
