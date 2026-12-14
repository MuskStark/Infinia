import { describe, expect, it } from 'vitest'

import { extractHrefs, checkLinks } from './link-check.js'
import { finalTargetOf, resolveAuthoredHref, type BuiltPage, type Section } from './model.js'
import { renderMarkdown } from './markdown.js'

function built(lang: 'en' | 'zh', section: string, pagePath: string, body: string): BuiltPage {
  const rendered = renderMarkdown(body)
  const siteDir =
    lang === 'zh' ? `zh/${section}` : section
  return {
    page: {
      lang,
      section: section as BuiltPage['page']['section'],
      pagePath,
      sourcePath: `src/${lang}/${section}/${pagePath}.md`,
      title: pagePath,
      audience: 'end-user',
      order: undefined,
      body,
    },
    html: rendered.html,
    headings: rendered.headings,
    siteDir: pagePath === 'index' ? siteDir : `${siteDir}/${pagePath}`,
  }
}

describe('resolveAuthoredHref', () => {
  it('resolves siblings and cross-section links in the flat section namespace', () => {
    const en = { lang: 'en' as const, section: 'cli' as Section }
    expect(resolveAuthoredHref('serve', en)).toEqual({ path: 'cli/serve', anchor: '' })
    expect(resolveAuthoredHref('../configuration/environment', en)).toEqual({
      path: 'configuration/environment',
      anchor: '',
    })
    expect(resolveAuthoredHref('exit-codes#sigint', en)).toEqual({ path: 'cli/exit-codes', anchor: 'sigint' })
  })

  it('resolves inside the zh tree and canonicalizes …/index', () => {
    const zh = { lang: 'zh' as const, section: 'quick-start' as Section }
    expect(resolveAuthoredHref('../cli/index', zh)).toEqual({ path: 'zh/cli', anchor: '' })
    expect(resolveAuthoredHref('installation', zh)).toEqual({ path: 'zh/quick-start/installation', anchor: '' })
  })

  it('treats external links as null and bare anchors as same-page', () => {
    const en = { lang: 'en' as const, section: 'cli' as Section }
    expect(resolveAuthoredHref('https://example.com', en)).toBeNull()
    expect(resolveAuthoredHref('#details', en)).toEqual({ path: '', anchor: 'details' })
  })
})

describe('finalTargetOf', () => {
  const dirs = new Set(['cli', 'cli/serve', 'configuration/environment'])
  it('returns the target when the own tree has it', () => {
    expect(finalTargetOf('cli/serve', 'en', dirs)).toBe('cli/serve')
    // A zh link into a section that lacks zh pages falls back to English.
    expect(finalTargetOf('zh/cli/serve', 'zh', dirs)).toBe('cli/serve')
    expect(finalTargetOf('zh/nothing/here', 'zh', dirs)).toBeNull()
  })

  it('falls back to the en page for a zh link into a section without zh pages', () => {
    expect(finalTargetOf('zh/configuration/environment', 'zh', dirs)).toBe('configuration/environment')
  })
})

describe('checkLinks', () => {
  it('accepts good links and anchors, ignores external links', () => {
    const pages = [
      built('en', 'cli', 'index', '# Details\n\n[serve](serve) and [env](../configuration/environment) plus [x](https://example.com)\n'),
      built('en', 'cli', 'serve', '# Details\n\n[back](index#details)\n'),
      built('en', 'configuration', 'environment', 'text here\n'),
    ]
    expect(checkLinks({ pages })).toEqual([])
  })

  it('lists a dead internal link as page → target', () => {
    const pages = [
      built('en', 'cli', 'index', '[missing](no-such-page)\n'),
      built('en', 'cli', 'serve', 'text here\n'),
    ]
    const errors = checkLinks({ pages })
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('cli → no-such-page')
  })

  it('flags an anchor that matches no heading of the target', () => {
    const pages = [
      built('en', 'cli', 'index', '[x](serve#no-such-heading)\n'),
      built('en', 'cli', 'serve', '# Details\n'),
    ]
    const errors = checkLinks({ pages })
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('serve#no-such-heading')
  })

  it('flags a same-page anchor that matches no heading', () => {
    const pages = [built('en', 'cli', 'serve', '[x](#absent)\n')]
    expect(checkLinks({ pages })).toHaveLength(1)
  })
})

describe('extractHrefs', () => {
  it('collects every anchor href in order', () => {
    const hrefs = extractHrefs('<p><a href="a">1</a><a class="x" href="b">2</a><a href="https://e.com">3</a></p>')
    expect(hrefs).toEqual(['a', 'b', 'https://e.com'])
  })
})
