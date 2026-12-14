import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { checkInternalIds } from './checks.js'
import { parseFrontMatter } from './front-matter.js'
import { renderMarkdown } from './markdown.js'
import { collectPages } from './pages.js'
import type { Audience, Lang, Section } from './model.js'

/**
 * The bilingual page pairs of the account/store/cloud batch: each page must
 * exist in both language trees at the same path, carry the audience the
 * information architecture assigns, mirror the heading structure of its
 * counterpart, and keep the internal process ids the content rules ban out
 * of every page of the real tree.
 */

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

interface PairSpec {
  section: Section
  page: string
  title: Record<Lang, string>
  audience: Audience
}

const PAIRS: PairSpec[] = [
  { section: 'configuration', page: 'account', title: { en: 'Account', zh: '账号' }, audience: 'end-user' },
  { section: 'plugin-dev', page: 'store', title: { en: 'Plugin store', zh: '插件商店' }, audience: 'end-user' },
  {
    section: 'plugin-dev',
    page: 'installing',
    title: { en: 'Installing plugins', zh: '安装插件' },
    audience: 'end-user',
  },
  {
    section: 'plugin-dev',
    page: 'publishing',
    title: { en: 'Publishing plugins', zh: '发布插件' },
    audience: 'plugin-author',
  },
  {
    section: 'cli',
    page: 'cloud',
    title: { en: 'The infinia cloud commands', zh: 'infinia cloud 命令' },
    audience: 'operator',
  },
]

function requiredPage(
  byKey: Map<string, ReturnType<typeof collectPages>['pages'][number]>,
  lang: Lang,
  pair: PairSpec,
): ReturnType<typeof collectPages>['pages'][number] {
  const page = byKey.get(`${lang}:${pair.section}/${pair.page}`)
  if (page === undefined) {
    throw new Error(`missing page: src/${lang}/${pair.section}/${pair.page}.md`)
  }
  return page
}

describe('the bilingual page pairs', () => {
  const collected = collectPages(join(packageRoot, 'src'))
  const byKey = new Map(collected.pages.map((page) => [`${page.lang}:${page.section}/${page.pagePath}`, page]))

  it('collects the whole real source tree without structural errors', () => {
    expect(collected.errors).toEqual([])
  })

  for (const pair of PAIRS) {
    it(`has ${pair.section}/${pair.page} in both languages with valid front-matter`, () => {
      for (const lang of ['en', 'zh'] as const) {
        const page = requiredPage(byKey, lang, pair)
        expect(page.title).toBe(pair.title[lang])
        expect(page.audience).toBe(pair.audience)
        const matter = parseFrontMatter(readFileSync(page.sourcePath, 'utf8'), page.sourcePath)
        expect(matter.title).toBe(pair.title[lang])
        expect(matter.audience).toBe(pair.audience)
      }
    })

    it(`mirrors the heading structure of ${pair.section}/${pair.page} across languages`, () => {
      const enHeadings = renderMarkdown(requiredPage(byKey, 'en', pair).body).headings
      const zhHeadings = renderMarkdown(requiredPage(byKey, 'zh', pair).body).headings
      expect(zhHeadings.map((heading) => heading.id)).toHaveLength(enHeadings.length)
    })
  }

  it('keeps internal process ids out of every page of the real tree', () => {
    const offenders = collected.pages.flatMap((page) => checkInternalIds(page))
    expect(offenders).toEqual([])
  })
})
