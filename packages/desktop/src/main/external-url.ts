import { assertHttpUrl } from '../ipc-contracts.js'

/**
 * The outcome for a `window.open` / target=_blank request (spec S-20 R8).
 * The window itself is always denied; only a URL the external-URL policy
 * accepts is handed to the system browser.
 */
export interface WindowOpenDecision {
  action: 'deny'
  /** The URL to open in the system browser, or `null` when it is refused. */
  openExternally: string | null
}

/**
 * Decides a window-open request with the SAME guard as the IPC
 * `platform:openExternal` channel (`assertHttpUrl`, R10) —
 * 〔2026-12-13 补 · 代码审查〕: the two exits used to carry separately
 * written policies (a `startsWith('http://')` prefix test here, a parsed
 * protocol check there), so a URL one accepted the other could refuse.
 * Unparsable and non-http(s) URLs open nothing.
 */
export function windowOpenDecision(url: string): WindowOpenDecision {
  try {
    assertHttpUrl(url)
  } catch {
    return { action: 'deny', openExternally: null }
  }
  return { action: 'deny', openExternally: url }
}
