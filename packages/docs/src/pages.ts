import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  BilingualSections,
  Languages,
  Sections,
  isKebabPageName,
  type BuildError,
  type Lang,
  type Section,
  type SourcePage,
} from './model.js'
import { FrontMatterError, parseFrontMatter } from './front-matter.js'

/**
 * Source tree collection (docs site rules): `src/<lang>/<section>/<page>.md`
 * with the nine fixed sections; page names kebab-case; unknown sections
 * rejected; quick-start and CLI must be fully bilingual. Every problem is
 * reported with its file path — the build never guesses.
 */

export interface CollectedTree {
  pages: SourcePage[]
  errors: BuildError[]
}

function collectLanguage(srcDir: string, lang: Lang): CollectedTree {
  const pages: SourcePage[] = []
  const errors: BuildError[] = []
  const langDir = join(srcDir, lang)
  let sectionDirs: string[]
  try {
    sectionDirs = readdirSync(langDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  } catch {
    errors.push({ file: langDir, line: undefined, message: `cannot read language directory: ${lang}` })
    return { pages, errors }
  }
  for (const section of sectionDirs) {
    if (!(Sections as readonly string[]).includes(section)) {
      errors.push({
        file: join(langDir, section),
        line: undefined,
        message: `unknown top-level section: ${section}`,
      })
      continue
    }
    const sectionDir = join(langDir, section)
    const files = readdirSync(sectionDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort()
    if (files.length === 0) {
      errors.push({ file: sectionDir, line: undefined, message: `section has no pages` })
    }
    for (const file of files) {
      const sourcePath = join(sectionDir, file)
      const baseName = file.replace(/\.md$/, '')
      if (!isKebabPageName(baseName)) {
        errors.push({
          file: sourcePath,
          line: undefined,
          message: `page file name must be kebab-case: ${file}`,
        })
        continue
      }
      let source: string
      try {
        source = readFileSync(sourcePath, 'utf8')
      } catch (error) {
        errors.push({
          file: sourcePath,
          line: undefined,
          message: `cannot read page: ${error instanceof Error ? error.message : String(error)}`,
        })
        continue
      }
      try {
        const matter = parseFrontMatter(source, sourcePath)
        pages.push({
          lang,
          section: section as Section,
          pagePath: baseName,
          sourcePath,
          title: matter.title,
          audience: matter.audience,
          order: matter.order,
          body: matter.body,
        })
      } catch (error) {
        if (error instanceof FrontMatterError) {
          errors.push({ file: sourcePath, line: undefined, message: error.message })
        } else {
          errors.push({
            file: sourcePath,
            line: undefined,
            message: `cannot parse page: ${error instanceof Error ? error.message : String(error)}`,
          })
        }
      }
    }
  }
  return { pages, errors }
}

/** Cross-language checks: bilingual sections must have both trees. */
function checkBilingual(pages: SourcePage[]): BuildError[] {
  const errors: BuildError[] = []
  const keys = new Set(pages.map((page) => `${page.lang}:${page.section}/${page.pagePath}`))
  for (const section of BilingualSections) {
    for (const page of pages.filter((candidate) => candidate.section === section)) {
      const counterpart = `${page.lang === 'en' ? 'zh' : 'en'}:${page.section}/${page.pagePath}`
      if (!keys.has(counterpart)) {
        errors.push({
          file: page.sourcePath,
          line: undefined,
          message: `bilingual section '${section}' requires a counterpart page: ${counterpart}`,
        })
      }
    }
  }
  return errors
}

/** Walks `src/en` and `src/zh`, validating structure and front-matter. */
export function collectPages(srcDir: string): CollectedTree {
  const pages: SourcePage[] = []
  const errors: BuildError[] = []
  for (const lang of Languages) {
    const tree = collectLanguage(srcDir, lang)
    pages.push(...tree.pages)
    errors.push(...tree.errors)
  }
  errors.push(...checkBilingual(pages))
  return { pages, errors }
}
