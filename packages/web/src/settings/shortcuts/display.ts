/*
 * Badge display for the shortcuts page (card U7, specs/web/SPEC.md R91):
 * resolves the catalog's display tokens into per-platform labels and the
 * joined text the search matches against, mirroring Cherry's
 * formatShortcutDisplay/formatKeyDisplay (read-only reference; the web page
 * only ever shows the two-token Mod+key shape its listener accepts).
 */
import { isApplePlatform } from '../../shortcuts/useGlobalShortcuts.js'

/** `Mod` → ⌘ / Ctrl; everything else passes through verbatim. */
export function displayToken(token: string, apple: boolean): string {
  if (token === 'Mod') return apple ? '⌘' : 'Ctrl'
  if (token === 'Mod+') return apple ? '⌘+' : 'Ctrl+'
  return token
}

/** The badge labels of one binding, e.g. ['Ctrl', 'K'] / ['⌘', 'K']. */
export function badgeLabelsOf(tokens: readonly string[], apple: boolean): string[] {
  return tokens.map((token) => displayToken(token, apple))
}

/** The joined search text of a binding ("ctrl f" / "⌘F"), like Cherry's. */
export function bindingSearchText(tokens: readonly string[], apple: boolean): string {
  return badgeLabelsOf(tokens, apple).join(apple ? '' : ' ').toLowerCase()
}

/** The `Ctrl+` / `⌘+` prefix the 数字快捷键 card composes its labels with. */
export function modPrefix(apple: boolean): string {
  return apple ? '⌘+' : 'Ctrl+'
}

export { isApplePlatform }
