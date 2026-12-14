import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { checkEmptyPage, checkInternalIds, checkPlaceholders } from './checks.js'
import { renderMarkdown } from './markdown.js'
import { collectPages } from './pages.js'
import { renderPageHtml, renderRootRedirect, buildSiteModel } from './render.js'
import { checkLinks } from './link-check.js'
import { Sections, siteDirOf, type BuiltPage, type BuildError } from './model.js'

/**
 * Build pipeline (docs site rules): collect → validate front-matter and
 * structure → render → content checks → stage the output → link check →
 * publish. Publishing is atomic: everything is written to a staging
 * directory and only swapped into `dist/site` when ALL gates are green, so
 * a red build leaves the previous output in place.
 */

export interface PipelineOptions {
  /** Package root holding `src/` (default: the real package root). */
  packageRoot: string
  /** Output root (default: `<packageRoot>/dist/site`). */
  outDir: string
  /** Write the staged output even when a gate is red (tests only). */
  keepStagingOnFailure?: boolean
}

export interface PipelineResult {
  ok: boolean
  errors: BuildError[]
  pageCount: number
  /** Where the green build was published; undefined on a red build. */
  publishedTo: string | undefined
}

const PUBLISHED_DIR = 'site'
const STAGING_DIR = '.staging'

/** Renders every page body and assembles the in-memory site model. */
function buildModel(packageRoot: string): { pages: BuiltPage[]; errors: BuildError[] } {
  const collected = collectPages(join(packageRoot, 'src'))
  const errors: BuildError[] = [...collected.errors]
  const pages: BuiltPage[] = collected.pages.map((page) => {
    const rendered = renderMarkdown(page.body)
    const built: BuiltPage = {
      page,
      html: rendered.html,
      headings: rendered.headings,
      siteDir: siteDirOf(page),
    }
    errors.push(...checkInternalIds(page))
    errors.push(...checkPlaceholders(page))
    errors.push(...checkEmptyPage(page))
    return built
  })
  errors.push(...checkLinks({ pages }))
  return { pages, errors }
}

function listFilesRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFilesRecursive(full))
    else out.push(full)
  }
  return out
}

/** Runs the full pipeline; returns every gate error and the publish target. */
export function runPipeline(options: PipelineOptions): PipelineResult {
  const { pages, errors } = buildModel(options.packageRoot)
  const stagedDir = join(options.outDir, STAGING_DIR)
  rmSync(stagedDir, { recursive: true, force: true })
  mkdirSync(stagedDir, { recursive: true })

  const site = buildSiteModel(pages)
  for (const page of pages) {
    // Every page publishes as `<siteDir>/index.html` — the section landing
    // page IS the section directory, other pages own one directory each.
    // Static servers redirect `…/serve` to `…/serve/`, so bare deep links work.
    const depth = page.siteDir.split('/').filter((part) => part !== '').length
    const prefix = '../'.repeat(Math.max(0, depth - 1)) || './'
    const html = renderPageHtml(site, page, prefix)
    const dir = join(stagedDir, page.siteDir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.html'), html)
  }
  // The root redirect points at the first section that actually has pages,
  // preferring English (source language).
  const firstSection =
    Sections.find((section) => pages.some((page) => page.page.lang === 'en' && page.page.section === section)) ??
    Sections[0]
  writeFileSync(join(stagedDir, 'index.html'), renderRootRedirect(firstSection))

  let ok = errors.length === 0
  if (options.keepStagingOnFailure === true || ok) {
    // Publish (or retain for inspection): swap the staging tree in.
    const published = join(options.outDir, PUBLISHED_DIR)
    rmSync(published, { recursive: true, force: true })
    if (ok) {
      renameSync(stagedDir, published)
      return { ok: true, errors: [], pageCount: pages.length, publishedTo: published }
    }
    return { ok: false, errors, pageCount: pages.length, publishedTo: undefined }
  }
  if (existsSync(stagedDir)) rmSync(stagedDir, { recursive: true, force: true })
  return { ok: false, errors, pageCount: pages.length, publishedTo: undefined }
}

/** The set of published files, used by tests to assert the layout. */
export function publishedFiles(outDir: string): string[] {
  const published = join(outDir, PUBLISHED_DIR)
  if (!existsSync(published)) return []
  return listFilesRecursive(published)
}
