import { describe, expect, it } from 'vitest'

import { checkEmptyPage, checkInternalIds, checkPlaceholders } from './checks.js'
import type { SourcePage } from './model.js'

function page(body: string, title = 'Test page'): SourcePage {
  return {
    lang: 'en',
    section: 'quick-start',
    pagePath: 'index',
    sourcePath: 'src/en/quick-start/index.md',
    title,
    audience: 'end-user',
    order: undefined,
    body,
  }
}

const FILLER = 'This paragraph exists only to push the page over the minimum visible length. '.repeat(4)

describe('checkInternalIds', () => {
  it('flags spec, card, decision and rule ids with their line numbers', () => {
    const errors = checkInternalIds(page(`fine line\nsee the route table in S-15 and card R4.2, example F2.1, decision D-5, rule R41\n`))
    expect(errors).toHaveLength(1)
    expect(errors[0]!.line).toBe(2)
    expect(errors[0]!.message).toContain('S-15')
    expect(errors[0]!.message).toContain('R4.2')
  })

  it('does not flag ordinary prose, dates or version numbers', () => {
    const errors = checkInternalIds(
      page('Port 24058 since 2026-12; the format is version 1. Run `infinia serve --web` on IPv4 or IPv6.\n'),
    )
    expect(errors).toHaveLength(0)
  })
})

describe('checkPlaceholders', () => {
  it('flags placeholder markers in the body and title', () => {
    const errors = checkPlaceholders(page(`${FILLER}\nTODO: finish this\n`))
    expect(errors).toHaveLength(1)
    const titled = checkPlaceholders(page(FILLER, 'Draft TBD'))
    expect(titled).toHaveLength(1)
  })

  it('accepts ordinary text', () => {
    expect(checkPlaceholders(page(FILLER))).toHaveLength(0)
  })
})

describe('checkEmptyPage', () => {
  it('flags a page under the visible-text threshold', () => {
    const errors = checkEmptyPage(page('# Title\n\nOne short line.\n'))
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('too short')
  })

  it('accepts a page with real content', () => {
    expect(checkEmptyPage(page(FILLER))).toHaveLength(0)
  })
})
