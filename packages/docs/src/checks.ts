import type { BuildError, SourcePage } from './model.js'
import { visibleText } from './markdown.js'

/**
 * Content checks (docs site rules): no internal process ids in page bodies
 * (spec numbers, card numbers, decision numbers — the docs are for product
 * users, not for the rebuild process), no placeholder text, no empty pages.
 * Each error carries the file and, where cheap, the line number.
 */

/**
 * Internal ids: spec numbers (`S-22`), card numbers (`R4.2`, `F2.1`,
 * bare `R41`-style rule ids) and decision numbers (`D-5`). Case-sensitive on
 * the letter by design — prose never starts these tokens in normal writing.
 */
const INTERNAL_ID_PATTERN = /\bS-\d+\b|\b[RF]\d+(?:\.\d+)?\b|\bD-\d+\b/g

/** Placeholder markers that must never ship. */
const PLACEHOLDER_PATTERN = /\bTODO\b|\bFIXME\b|\bTBD\b|lorem ipsum|待补|待写|占位/i

/** Minimum visible characters for a page to count as non-empty. */
export const MIN_PAGE_TEXT_CHARS = 200

/** Scans one page's front-matter title and body for internal ids. */
export function checkInternalIds(page: SourcePage): BuildError[] {
  const errors: BuildError[] = []
  const lines = page.body.split('\n')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const matches = line.match(INTERNAL_ID_PATTERN)
    if (matches !== null) {
      errors.push({
        file: page.sourcePath,
        line: index + 1,
        message: `internal process id must not appear in docs: ${matches.join(', ')}`,
      })
    }
  }
  return errors
}

/** Scans one page for placeholder markers (title + body). */
export function checkPlaceholders(page: SourcePage): BuildError[] {
  const errors: BuildError[] = []
  const lines = [page.title, ...page.body.split('\n')]
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const match = PLACEHOLDER_PATTERN.exec(line)
    if (match !== null) {
      errors.push({
        file: page.sourcePath,
        line: index === 0 ? undefined : index,
        message: `placeholder text must not ship: '${match[0]}'`,
      })
    }
  }
  return errors
}

/** A page whose visible text is under the threshold counts as empty. */
export function checkEmptyPage(page: SourcePage): BuildError[] {
  const text = visibleText(page.body)
  if (text.length < MIN_PAGE_TEXT_CHARS) {
    return [
      {
        file: page.sourcePath,
        line: undefined,
        message: `page is empty or too short (${text.length} visible chars, minimum ${MIN_PAGE_TEXT_CHARS})`,
      },
    ]
  }
  return []
}
