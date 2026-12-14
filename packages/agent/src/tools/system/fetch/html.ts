/**
 * Pure HTML extraction for the `fetch` tool (builtin.md): the page title, a
 * markdown-ish text extract with code blocks kept as fences, and the
 * outbound links. String processing only — no I/O, no dependencies. The
 * parser is deliberately lenient: real pages are not guaranteed well-formed,
 * so every step degrades gracefully instead of throwing.
 */

const COMMENTS = /<!--[\s\S]*?-->/g
const STRIP_BLOCK = /<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi
const STRIP_HEAD = /<head\b[\s\S]*?<\/head\s*>/gi
const STRIP_ANCHOR = /<a\b[^>]*>[\s\S]*?<\/a\s*>/gi
const TITLE = /<title[^>]*>([\s\S]*?)<\/title\s*>/i
const ANCHOR = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi
const PRE = /<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  bull: '•',
  copy: '©',
  gt: '>',
  laquo: '«',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  raquo: '»',
  rdquo: '”',
  reg: '®',
  rsquo: '’',
  hellip: '…',
  trade: '™',
}

function codePointOf(numeric: number): string {
  return Number.isInteger(numeric) && numeric > 0 && numeric <= 0x10_ffff
    ? String.fromCodePoint(numeric)
    : ''
}

/** Named and numeric HTML entities to text; unknown entities stay verbatim. */
export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => codePointOf(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal: string) => codePointOf(Number.parseInt(decimal, 10)))
    .replace(/&([a-z][a-z0-9]*);/gi, (match, name: string) => {
      const named = NAMED_ENTITIES[name.toLowerCase()]
      return named ?? match
    })
}

export function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ')
}

/** One trimmed line per source line; runs of blank lines collapse to one. */
function collapseLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[\t ]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function textOf(html: string): string {
  return collapseLines(decodeEntities(stripTags(html)))
}

/** The first `<title>` element's text; `''` when the page has none. */
export function extractTitle(html: string): string {
  const match = TITLE.exec(html)
  return textOf(match?.[1] ?? '')
}

export interface ExtractedLink {
  url: string
  /** The link's text, omitted when empty. */
  title?: string
}

/**
 * The first `limit` outbound http(s) links in document order, resolved
 * against `baseUrl`. Fragment-only and non-http(s) hrefs (mailto:, ftp:, …)
 * are skipped; unresolvable hrefs are skipped.
 */
export function extractLinks(html: string, baseUrl: string, limit: number): ExtractedLink[] {
  const cleaned = html.replace(COMMENTS, ' ').replace(STRIP_BLOCK, ' ')
  const links: ExtractedLink[] = []
  for (const match of cleaned.matchAll(ANCHOR)) {
    if (links.length >= limit) break
    const href = match[1] ?? match[2] ?? match[3] ?? ''
    if (href === '' || href.startsWith('#')) continue
    let resolved: URL
    try {
      resolved = new URL(href, baseUrl)
    } catch {
      continue
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue
    const label = textOf(match[4] ?? '')
    const link: ExtractedLink = { url: resolved.toString() }
    if (label !== '') link.title = label
    links.push(link)
  }
  return links
}

export interface ExtractedSummary {
  summary: string
  truncated: boolean
}

/**
 * The page's visible text as a markdown-ish extract: scripts, styles, the
 * head and anchor markup are dropped, `<pre>` blocks survive as fenced code
 * blocks, block-element boundaries become line breaks, and entities are
 * decoded. Text longer than `maxChars` is cut with `truncated: true`.
 */
export function extractSummary(html: string, maxChars: number): ExtractedSummary {
  const cleaned = html
    .replace(COMMENTS, ' ')
    .replace(STRIP_BLOCK, ' ')
    .replace(STRIP_HEAD, ' ')
    .replace(STRIP_ANCHOR, ' ')
  const withFences = cleaned.replace(PRE, (_match, inner: string) => {
    const code = decodeEntities(stripTags(inner)).replace(/[\t ]+/g, ' ').trim()
    return `\n\`\`\`\n${code}\n\`\`\`\n`
  })
  const asBlocks = withFences
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<hr\b[^>]*\/?>/gi, '\n')
    .replace(
      /<\/(p|div|section|article|header|footer|h[1-6]|li|tr|blockquote|table|ul|ol|dl|main|nav|aside|figcaption|form)\s*>/gi,
      '\n',
    )
  const text = collapseLines(decodeEntities(stripTags(asBlocks)))
  if (text.length <= maxChars) return { summary: text, truncated: false }
  return { summary: text.slice(0, maxChars), truncated: true }
}
