import { finalTargetOf, resolveAuthoredHref, type BuiltPage, type BuildError } from './model.js'

/**
 * Link check (docs site rules): after rendering, scan every page for
 * internal links and anchors. A link is internal when its href has no
 * scheme (http/https links are external and only format-checked by the
 * inline renderer). Authored links resolve through the generator's flat
 * section convention (see `resolveAuthoredHref`); a target must be a
 * generated page, and an anchor must match a real heading of the target
 * page. Dead links and anchor misses are listed `page → target` and fail
 * the build; the previous output stays published.
 */

/** Extracts `href` values of anchor tags from a rendered page. */
export function extractHrefs(html: string): string[] {
  const hrefs: string[] = []
  const pattern = /<a\s[^>]*href="([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html)) !== null) {
    hrefs.push(match[1] ?? '')
  }
  return hrefs
}

export interface LinkCheckInput {
  pages: BuiltPage[]
}

/**
 * Checks all internal links and anchors across the built pages. Pure: works
 * on the in-memory site model, so it can run on the staged output before it
 * replaces the published one.
 */
export function checkLinks(input: LinkCheckInput): BuildError[] {
  const errors: BuildError[] = []
  const dirs = new Set<string>()
  const headingIds = new Map<string, Set<string>>()
  for (const page of input.pages) {
    dirs.add(page.siteDir)
    headingIds.set(page.siteDir, new Set(page.headings.map((heading) => heading.id)))
  }
  for (const page of input.pages) {
    const displayName = page.siteDir
    for (const href of extractHrefs(page.html)) {
      const resolved = resolveAuthoredHref(href, page.page)
      if (resolved === null) continue
      if (resolved.path === '') {
        // Same-page anchor.
        const own = headingIds.get(page.siteDir)
        if (own === undefined || !own.has(resolved.anchor)) {
          errors.push({
            file: page.page.sourcePath,
            line: undefined,
            message: `anchor does not match any heading: ${displayName} → #${resolved.anchor}`,
          })
        }
        continue
      }
      const target = finalTargetOf(resolved.path, page.page.lang, dirs)
      if (target === null) {
        errors.push({
          file: page.page.sourcePath,
          line: undefined,
          message: `internal link target not found: ${displayName} → ${href}`,
        })
        continue
      }
      if (resolved.anchor !== '') {
        const ids = headingIds.get(target)
        if (ids === undefined || !ids.has(resolved.anchor)) {
          errors.push({
            file: page.page.sourcePath,
            line: undefined,
            message: `anchor does not match any heading: ${displayName} → ${href}`,
          })
        }
      }
    }
  }
  return errors
}
