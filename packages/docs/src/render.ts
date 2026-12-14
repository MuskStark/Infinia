import {
  Sections,
  SectionTitles,
  finalTargetOf,
  isSectionIndex,
  resolveAuthoredHref,
  type BuiltPage,
  type Lang,
  type Section,
  type SourcePage,
} from './model.js'

/**
 * Page shell rendering: the navigation tree is derived purely from the
 * directory structure (sections in their fixed order, pages sorted by their
 * optional `order` then file name), the language switcher renders only when
 * the counterpart page exists, and the stylesheet is embedded so the output
 * is a fully self-contained static file set.
 */

export interface SiteModel {
  pages: BuiltPage[]
  /** `lang:section/pagePath` → page, for counterpart lookup. */
  byKey: Map<string, BuiltPage>
}

/** Groups built pages for navigation; pure directory derivation. */
export function buildSiteModel(pages: BuiltPage[]): SiteModel {
  const byKey = new Map<string, BuiltPage>()
  for (const page of pages) {
    byKey.set(`${page.page.lang}:${page.page.section}/${page.page.pagePath}`, page)
  }
  return { pages, byKey }
}

/**
 * Relative href from one page's site directory to another's (e.g. from
 * `zh/quick-start/installation` to `zh/cli` → `../../cli/`). Both language
 * trees are isomorphic, so identical markdown links resolve inside each
 * tree independently; this helper is for generated chrome (nav, switcher).
 */
export function relativeHref(fromDir: string, toDir: string): string {
  const from = fromDir.split('/').filter((part) => part !== '')
  const to = toDir.split('/').filter((part) => part !== '')
  let common = 0
  while (common < from.length && common < to.length && from[common] === to[common]) {
    common += 1
  }
  const ups = '../'.repeat(from.length - common)
  const downs = to.slice(common)
  const tail = downs.length === 0 ? '' : `${downs.join('/')}/`
  const prefix = ups + tail
  return prefix === '' ? './' : prefix
}

/** Page order inside a section: explicit `order` first, then file name. */
function pageOrder(page: SourcePage): string {
  const orderPart = String(page.order ?? 500).padStart(4, '0')
  return `${orderPart}/${page.pagePath}`
}

const LANG_SWITCH_LABEL: Record<Lang, string> = { en: 'English', zh: '中文' }

const STYLESHEET = `
:root { --ink:#1f2328; --muted:#656d76; --line:#d8dee4; --accent:#0969da; --bg:#ffffff; --soft:#f6f8fa; }
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.65 -apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif; }
a { color:var(--accent); text-decoration:none; }
a:hover { text-decoration:underline; }
.layout { display:flex; min-height:100vh; }
nav.sidebar { width:250px; flex:0 0 250px; border-right:1px solid var(--line); padding:24px 16px 48px; }
nav.sidebar .brand { font-weight:700; font-size:17px; margin-bottom:4px; }
nav.sidebar .brand span { color:var(--muted); font-weight:400; }
nav.sidebar ul { list-style:none; margin:16px 0 0; padding:0; }
nav.sidebar li.section { margin-top:14px; }
nav.sidebar li.section > a { font-weight:600; color:var(--ink); display:block; padding:2px 8px; }
nav.sidebar li.section ul { margin-top:2px; }
nav.sidebar li.section ul a { display:block; padding:2px 8px 2px 20px; color:var(--muted); font-size:14px; }
nav.sidebar a.active { color:var(--accent); }
main { flex:1; min-width:0; padding:32px 40px 80px; max-width:860px; }
.lang-switch { font-size:13px; color:var(--muted); margin-bottom:8px; }
h1 { font-size:28px; line-height:1.25; border-bottom:1px solid var(--line); padding-bottom:8px; }
h2 { font-size:21px; margin-top:32px; }
h3 { font-size:17px; margin-top:24px; }
pre { background:var(--soft); border:1px solid var(--line); border-radius:6px; padding:12px 14px; overflow:auto; font-size:13.5px; }
code { font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; font-size:0.92em; background:var(--soft); border-radius:4px; padding:1px 4px; }
pre code { background:none; padding:0; }
ul, ol { padding-left:24px; }
li > ul { margin-top:2px; }
hr { border:none; border-top:1px solid var(--line); margin:28px 0; }
footer { margin-top:48px; color:var(--muted); font-size:13px; }
`

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The embedded nav tree for one page (relative links, active marking). */
function renderNav(site: SiteModel, current: BuiltPage): string {
  const lang = current.page.lang
  const items: string[] = []
  for (const section of Sections) {
    const sectionPages = site.pages
      .filter((page) => page.page.lang === lang && page.page.section === (section as Section))
      .sort((a, b) => pageOrder(a.page).localeCompare(pageOrder(b.page)))
    if (sectionPages.length === 0) continue
    const landing =
      sectionPages.find((page) => isSectionIndex(page.page)) ?? sectionPages[0]!
    const landingHref = relativeHref(current.siteDir, landing.siteDir)
    const landingActive = current.page.section === section && isSectionIndex(current.page)
    const children = sectionPages
      .filter((page) => !isSectionIndex(page.page))
      .map((page) => {
        const active = page === current ? ' class="active"' : ''
        const href = relativeHref(current.siteDir, page.siteDir)
        return `<li><a href="${href}"${active}>${escapeText(page.page.title)}</a></li>`
      })
    items.push(
      `<li class="section"><a href="${landingHref}"${landingActive ? ' class="active"' : ''}>${escapeText(
        SectionTitles[section][lang],
      )}</a>${children.length > 0 ? `<ul>${children.join('')}</ul>` : ''}</li>`,
    )
  }
  return `<nav class="sidebar"><div class="brand">Infinia <span>docs</span></div><ul>${items.join('')}</ul></nav>`
}

/**
 * Rewrites a page body's authored links into the final relative hrefs for
 * the page's real output location. The link checker validates the authored
 * form; the published pages carry this rewritten form, and both go through
 * the same resolution helpers, so the two can never disagree.
 */
export function rewriteBodyLinks(site: SiteModel, page: BuiltPage): string {
  const dirs = new Set(site.pages.map((entry) => entry.siteDir))
  return page.html.replace(/<a\s([^>]*)href="([^"]*)"/g, (match, attrs: string, href: string) => {
    const resolved = resolveAuthoredHref(href, page.page)
    if (resolved === null) return match
    if (resolved.path === '' && resolved.anchor !== '') {
      return `<a ${attrs}href="#${resolved.anchor}"`
    }
    const resolvedTarget =
      resolved.path === '' ? page.siteDir : finalTargetOf(resolved.path, page.page.lang, dirs)
    if (resolvedTarget === null) return match
    const finalHref =
      relativeHref(page.siteDir, resolvedTarget) + (resolved.anchor === '' ? '' : `#${resolved.anchor}`)
    return `<a ${attrs}href="${finalHref}"`
  })
}

/**
 * Renders one page into its full HTML shell. `prefix` is the relative href
 * prefix from the page back to the site root (`./`, `../`, `../../`).
 */
export function renderPageHtml(site: SiteModel, page: BuiltPage, prefix: string): string {
  const lang = page.page.lang
  const key = `${lang === 'en' ? 'zh' : 'en'}:${page.page.section}/${page.page.pagePath}`
  const counterpart = site.byKey.get(key)
  const langSwitch =
    counterpart === undefined
      ? ''
      : `<div class="lang-switch">${LANG_SWITCH_LABEL[lang]} · <a href="${relativeHref(
          page.siteDir,
          counterpart.siteDir,
        )}">${LANG_SWITCH_LABEL[lang === 'en' ? 'zh' : 'en']}</a></div>`
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(page.page.title)} · Infinia docs</title>
<style>${STYLESHEET}</style>
</head>
<body>
<div class="layout">
${renderNav(site, page)}
<main>
${langSwitch}
${rewriteBodyLinks(site, page)}
<footer>© 2026 Infinia · AGPL-3.0</footer>
</main>
</div>
</body>
</html>
`
}

/**
 * The site root page: a tiny redirect to the English quick-start landing
 * page (relative, so the site can be hosted under any base path).
 */
export function renderRootRedirect(firstSection: Section): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=./${firstSection}/">
<title>Infinia docs</title>
</head>
<body>
<p><a href="./${firstSection}/">Infinia docs</a></p>
</body>
</html>
`
}
