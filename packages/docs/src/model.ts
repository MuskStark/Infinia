/**
 * Site model (docs site v1). The information architecture is fixed: exactly
 * nine top-level sections, English as the source language (`src/en/`) with
 * Chinese mirrors (`src/zh/`). The quick-start and CLI sections must be
 * fully bilingual; every other section may lag behind in Chinese.
 */

/** The three page audiences (front-matter `audience`). */
export const Audiences = ['end-user', 'plugin-author', 'operator'] as const
export type Audience = (typeof Audiences)[number]

/** The two site languages. English is the source, Chinese the mirror. */
export const Languages = ['en', 'zh'] as const
export type Lang = (typeof Languages)[number]

/** The nine fixed top-level sections, in navigation order. */
export const Sections = [
  'quick-start',
  'configuration',
  'permissions',
  'mcp',
  'skills',
  'workflows',
  'plugin-dev',
  'cli',
  'desktop',
] as const
export type Section = (typeof Sections)[number]

/** Sections whose whole page set must exist in both languages. */
export const BilingualSections: readonly Section[] = ['quick-start', 'cli']

/** Display label of each section in both languages (navigation titles). */
export const SectionTitles: Record<Section, Record<Lang, string>> = {
  'quick-start': { en: 'Quick start', zh: '快速开始' },
  configuration: { en: 'Configuration', zh: '配置' },
  permissions: { en: 'Permissions', zh: '权限' },
  mcp: { en: 'MCP', zh: 'MCP' },
  skills: { en: 'Skills', zh: '技能' },
  workflows: { en: 'Workflows', zh: '工作流' },
  'plugin-dev': { en: 'Plugin development', zh: '插件开发' },
  cli: { en: 'Command line', zh: '命令行' },
  desktop: { en: 'Desktop', zh: '桌面端' },
}

/**
 * One parsed source page. `sectionPath` is the page path inside its section
 * tree without extension (e.g. `first-session` for a section index, empty
 * string for the section's own `index`).
 */
export interface SourcePage {
  lang: Lang
  section: Section
  /** Path inside the section without extension; `index` is the landing page. */
  pagePath: string
  /** Absolute source file path (for error messages). */
  sourcePath: string
  title: string
  audience: Audience
  /** Optional navigation order within the section (lower comes first). */
  order: number | undefined
  /** Raw markdown body (front-matter removed). */
  body: string
}

/** One generated page. */
export interface BuiltPage {
  page: SourcePage
  /** Rendered HTML body (fragments, no shell). */
  html: string
  /** Headings with their anchor ids (h1–h4), for anchor validation. */
  headings: HeadingId[]
  /** Site-relative directory holding this page's `index.html`, e.g. `cli/serve`. */
  siteDir: string
}

export interface HeadingId {
  id: string
  text: string
}

/** Checks and pipeline problems, each tied to a source file. */
export interface BuildError {
  file: string
  line: number | undefined
  message: string
}

/** True when the page is a section landing page (`index.md`). */
export function isSectionIndex(page: SourcePage): boolean {
  return page.pagePath === 'index'
}

/**
 * Site-relative directory of a page: en pages live at the root, zh under
 * `zh/`. The section landing page (`index`) IS the section directory; every
 * other page gets its own directory (`cli/serve` holds `index.html`).
 */
export function siteDirOf(page: SourcePage): string {
  const langPrefix = page.lang === 'zh' ? 'zh/' : ''
  if (isSectionIndex(page)) return `${langPrefix}${page.section}`
  return `${langPrefix}${page.section}/${page.pagePath}`
}

/**
 * Authoring convention for links inside page bodies: all pages of a section
 * are written as flat siblings in one namespace — `serve` names a sibling of
 * the current section, `../cli/serve` a page in another section. The
 * generator resolves such a link against the current page's flat section
 * namespace (en: `<section>`, zh: `zh/<section>`) and renders the final
 * relative href for the page's real output location, so the SAME markdown
 * works verbatim in both language trees.
 */
export function resolveAuthoredHref(
  href: string,
  page: Pick<SourcePage, 'lang' | 'section'>,
): { path: string; anchor: string } | null {
  if (/^(https?:|mailto:)/i.test(href)) return null
  if (href.startsWith('#')) return { path: '', anchor: href.slice(1) }
  const [rawPath, anchorPart] = href.split('#', 2)
  const anchor = anchorPart ?? ''
  const normalized = (rawPath ?? '').replace(/\/+$/, '').replace(/\.html$/, '')
  const stack: string[] = page.lang === 'zh' ? ['zh', page.section] : [page.section]
  for (const segment of normalized.split('/')) {
    if (segment === '.' || segment === '') continue
    if (segment === '..') stack.pop()
    else stack.push(segment)
  }
  // `…/index` names the section landing page, whose directory is the
  // section itself.
  if (stack[stack.length - 1] === 'index') stack.pop()
  return { path: stack.join('/'), anchor }
}

/**
 * Where an authored target actually publishes. A zh page linking into a
 * section without a zh mirror falls back to the English page, so missing
 * mirrors never turn into dead links (they are a bilingual-completeness
 * concern, checked separately for the two mandatory sections).
 */
export function finalTargetOf(resolvedPath: string, lang: string, dirs: Set<string>): string | null {
  if (dirs.has(resolvedPath)) return resolvedPath
  if (lang === 'zh') {
    const en = resolvedPath.replace(/^zh\//, '')
    if (dirs.has(en)) return en
  }
  return null
}

/** Kebab-case page file name (without extension). */
const PAGE_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** Validates a page file name (kebab-case, no extension). */
export function isKebabPageName(name: string): boolean {
  return PAGE_NAME_PATTERN.test(name)
}
