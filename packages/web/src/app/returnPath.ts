// Where 「← 返回」 in the settings window leads (specs/web/SPEC.md R104).
// Settings is a route of the same window: entering it replaces the session
// page the user was reading, so "back" has to return to THAT page. It used to
// navigate to `/`, which opens (or mints) the latest empty session — every
// visit to the settings switched the conversation away.
//
// The main shell records its own location as it renders; the settings title
// bar reads it when 返回 is clicked. `sessionStorage` is per window: a
// settings window opened on its own (a deep link, a second window) finds no
// record and returns home, as before.

const KEY = 'infinia.return-path'

/** A path inside this app that `navigate` can take as `href`. */
export type ReturnPath = string

/**
 * Routes that are not the main shell: the settings window and the first-run
 * wizard replace the shell in the same window. On the way there the shell
 * renders once more with the new location before it unmounts — recording
 * that would make 返回 point back into the settings it is leaving.
 */
const NOT_SHELL_PATH = /^\/(settings|setup)(\/|$)/

/** Remembers `path` (pathname + search of a main-shell page) as the way back. */
export function rememberReturnPath(path: string): void {
  const pathname = path.split('?')[0] ?? path
  if (NOT_SHELL_PATH.test(pathname)) return
  try {
    sessionStorage.setItem(KEY, path)
  } catch {
    // Storage unavailable (privacy mode, quota): 返回 falls back to home.
  }
}

/** The remembered way back, or `null` when no main-shell page was recorded. */
export function returnPath(): ReturnPath | null {
  try {
    const value = sessionStorage.getItem(KEY)
    // Only a same-app absolute path: never an outside URL or a relative one.
    return value !== null && value.startsWith('/') && !value.startsWith('//') ? value : null
  } catch {
    return null
  }
}
