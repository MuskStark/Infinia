/**
 * Pure HTML extraction for the `fetch` tool (builtin.md): the page title, a
 * markdown-ish text extract with code blocks kept as fences, and the
 * outbound links. String processing only — no I/O, no dependencies. The
 * parser is deliberately lenient: real pages are not guaranteed well-formed,
 * so every step degrades gracefully instead of throwing.
 *
 * 〔2026-12-29 补 · 安全审查〕every region pass is a linear `indexOf` scan
 * over ONE lowercased copy of the body, cutting or capturing by slicing the
 * original — the former lazy `[\s\S]*?` regexes backtracked quadratically on
 * bodies of unmatched openers (a 683 KiB `<a>` run ran 36 s synchronously,
 * past the tool deadline, with zero event-loop ticks, freezing the whole
 * serve process). A deletion pass whose opener never closes makes the rest
 * one region, cut once; a capture pass skips it, and once no closer exists
 * anywhere the remaining openers skip in constant time (builtin.md fetch,
 * 性能例).
 */

/** Options of one region pass; plain tags close loosely, comments exactly. */
interface PassOptions {
  /** A word character after the name (`<prexis`) is a different tag (`\b`). */
  boundary: boolean
  /** The open tag must reach a `>` before a region may start. */
  closed: boolean
  /** The closer tolerates whitespace before its `>` (`</a >`). */
  loose: boolean
}

/** The pass shape of a plain HTML tag (`<head …>…</head >`). */
const TAG: PassOptions = { boundary: true, closed: true, loose: true }

/** The pass shape of a comment (`<!-- … -->`, exact closer, no open tag). */
const COMMENT: PassOptions = { boundary: false, closed: false, loose: false }

/** `<title[^>]*>`: no name boundary, but a closed open tag, loose closer. */
const TITLE_TAG: PassOptions = { boundary: false, closed: true, loose: true }

/** builtin.md: these elements are opaque whole, however their text reads. */
const BLOCK_TAGS = ['script', 'style', 'noscript', 'template', 'svg']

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

/** The regex `\b` word set over a lowercased string: a longer tag continues. */
function isWordChar(char: string | undefined): boolean {
  return char !== undefined && ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9') || char === '_')
}

/** JS `\s` on one character (open-tag scanning only). */
function isSpace(char: string | undefined): boolean {
  return char !== undefined && /\s/.test(char)
}

/** Optional whitespace then `>`, sticky so `lastIndex` pins the position. */
const CLOSER_TAIL = /\s*>/y

/** Memo of a failed closer search: absent stays absent as the scan advances. */
interface CloserMemo {
  missing: boolean
}

/** Span of one well-formed closer: the closer tag through its `>`. */
interface CloserSpan {
  start: number
  end: number
}

/**
 * The first well-formed closer from `from` in the lowercased copy, or `null`
 * (`loose` allows whitespace before the `>`; exact closers end at the tag).
 * A failed search memoizes — every later query answers `null` in constant
 * time, which keeps a body without any closer linear.
 */
function findCloser(lower: string, from: number, closer: string, options: PassOptions, memo: CloserMemo): CloserSpan | null {
  if (memo.missing) return null
  let at = lower.indexOf(closer, from)
  while (at !== -1) {
    if (!options.loose) return { start: at, end: at + closer.length }
    CLOSER_TAIL.lastIndex = at + closer.length
    if (CLOSER_TAIL.exec(lower) !== null) return { start: at, end: CLOSER_TAIL.lastIndex }
    at = lower.indexOf(closer, at + 1)
  }
  memo.missing = true
  return null
}

/**
 * One deletion pass, linear (builtin.md fetch 语义 〔2026-12-29 补 · 安全
 * 审查〕): every `opener … closer` region becomes a single space, as the
 * former lazy regex produced, but with no backtracking. When a real opener
 * has no closer, the rest of the input is one region cut once.
 */
function cutRegions(html: string, opener: string, closer: string, options: PassOptions): string {
  const lower = html.toLowerCase()
  const memo: CloserMemo = { missing: false }
  let out = ''
  let pos = 0
  let at = lower.indexOf(opener)
  while (at !== -1) {
    if (options.boundary && isWordChar(lower[at + opener.length])) {
      at = lower.indexOf(opener, at + 1)
      continue
    }
    const gt = options.closed ? lower.indexOf('>', at + opener.length) : at + opener.length
    if (gt === -1) break // no closed open tag ahead: nothing more can be cut
    const searchFrom = options.closed ? gt + 1 : at + opener.length
    const found = findCloser(lower, searchFrom, closer, options, memo)
    if (found === null) return out + html.slice(pos, at) // unmatched opener: one region to the end
    out += html.slice(pos, at) + ' '
    pos = found.end
    at = lower.indexOf(opener, pos)
  }
  return out + html.slice(pos)
}

/** One well-formed `opener … closer` region found by a capture pass. */
interface TagRegion {
  start: number
  end: number
  /** The inner text, original casing. */
  inner: string
}

/**
 * The well-formed regions of one tag, in document order, linearly. An opener
 * without a closer is not a region — its text stays, as under the former
 * regex — and the closer memo keeps a body without any closer linear.
 */
function scanRegions(html: string, opener: string, closer: string, options: PassOptions): TagRegion[] {
  const lower = html.toLowerCase()
  const memo: CloserMemo = { missing: false }
  const regions: TagRegion[] = []
  let at = lower.indexOf(opener)
  while (at !== -1) {
    if (options.boundary && isWordChar(lower[at + opener.length])) {
      at = lower.indexOf(opener, at + 1)
      continue
    }
    const gt = options.closed ? lower.indexOf('>', at + opener.length) : at + opener.length
    if (gt === -1) break
    const searchFrom = options.closed ? gt + 1 : at + opener.length
    const found = findCloser(lower, searchFrom, closer, options, memo)
    if (found === null) {
      at = lower.indexOf(opener, at + 1)
      continue
    }
    regions.push({ start: at, end: found.end, inner: html.slice(gt + 1, found.start) })
    at = lower.indexOf(opener, found.end)
  }
  return regions
}

/** Rebuilds the input with every region's span replaced by `keep(region)`. */
function replaceRegions(html: string, regions: TagRegion[], keep: (inner: string) => string): string {
  if (regions.length === 0) return html
  let out = ''
  let pos = 0
  for (const region of regions) {
    out += html.slice(pos, region.start) + keep(region.inner)
    pos = region.end
  }
  return out + html.slice(pos)
}

/** The shared first cleaning of both extractions: comments, script-like blocks. */
function stripCommentsAndBlocks(html: string): string {
  let out = cutRegions(html, '<!--', '-->', COMMENT)
  for (const tag of BLOCK_TAGS) out = cutRegions(out, `<${tag}`, `</${tag}`, TAG)
  return out
}

/** The first `<title>` element's text; `''` when the page has none. */
export function extractTitle(html: string): string {
  const [first] = scanRegions(html, '<title', '</title', TITLE_TAG)
  return textOf(first?.inner ?? '')
}

export interface ExtractedLink {
  url: string
  /** The link's text, omitted when empty. */
  title?: string
}

/**
 * The `href` value's span inside a lowercased open-tag text, per the former
 * anchor regex: a word-boundary `href`, `=`, then a quoted or bare value
 * (`null` when the tag declares no parsable href). The span indexes the open
 * tag; the value itself is sliced from the original to keep its casing.
 */
function hrefSpanOf(openTag: string): { start: number; end: number } | null {
  let at = openTag.indexOf('href')
  while (at !== -1) {
    // `\bhref`: a word character before it (`xhref`) is a longer attribute.
    if (at > 0 && isWordChar(openTag[at - 1])) {
      at = openTag.indexOf('href', at + 1)
      continue
    }
    let cursor = at + 4
    while (isSpace(openTag[cursor])) cursor += 1
    if (openTag[cursor] !== '=') {
      at = openTag.indexOf('href', at + 1)
      continue
    }
    cursor += 1
    while (isSpace(openTag[cursor])) cursor += 1
    const quote = openTag[cursor]
    if ((quote === '"' || quote === "'") && openTag.indexOf(quote, cursor + 1) !== -1) {
      const close = openTag.indexOf(quote, cursor + 1)
      return { start: cursor + 1, end: close }
    }
    // Bare value — or a quote without its closer, which the former
    // alternation also fell through to: up to the next whitespace (an open
    // tag holds no `>`).
    let end = cursor
    while (end < openTag.length && !isSpace(openTag[end])) end += 1
    if (end === cursor) return null
    return { start: cursor, end }
  }
  return null
}

/**
 * The first `limit` outbound http(s) links in document order, resolved
 * against `baseUrl`. Fragment-only and non-http(s) hrefs (mailto:, ftp:, …)
 * are skipped; unresolvable hrefs are skipped.
 */
export function extractLinks(html: string, baseUrl: string, limit: number): ExtractedLink[] {
  const cleaned = stripCommentsAndBlocks(html)
  const lower = cleaned.toLowerCase()
  const memo: CloserMemo = { missing: false }
  const links: ExtractedLink[] = []
  const nextAnchor = (from: number): number => lower.indexOf('<a', from)
  let at = lower.indexOf('<a')
  while (at !== -1 && links.length < limit) {
    if (isWordChar(lower[at + 2])) {
      at = nextAnchor(at + 1)
      continue
    }
    const gt = lower.indexOf('>', at + 2)
    if (gt === -1) break
    const href = hrefSpanOf(lower.slice(at + 2, gt))
    const closer = href === null ? null : findCloser(lower, gt + 1, '</a', TAG, memo)
    const value = href === null ? '' : cleaned.slice(at + 2 + href.start, at + 2 + href.end)
    if (href === null || closer === null || value === '' || value.startsWith('#')) {
      at = nextAnchor(at + 1)
      continue
    }
    let resolved: URL
    try {
      resolved = new URL(value, baseUrl)
    } catch {
      at = nextAnchor(at + 1)
      continue
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      at = nextAnchor(at + 1)
      continue
    }
    const label = textOf(cleaned.slice(gt + 1, closer.start))
    const link: ExtractedLink = { url: resolved.toString() }
    if (label !== '') link.title = label
    links.push(link)
    at = nextAnchor(closer.end)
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
 * decoded. Text longer than `maxChars` is cut with `truncated: true`. The
 * region passes run in linear time (builtin.md fetch, 〔2026-12-29 补 · 安全
 * 审查〕); the block-element regexes below are bounded and stay as they are.
 */
export function extractSummary(html: string, maxChars: number): ExtractedSummary {
  let cleaned = stripCommentsAndBlocks(html)
  cleaned = cutRegions(cleaned, '<head', '</head', TAG)
  cleaned = cutRegions(cleaned, '<a', '</a', TAG)
  const withFences = replaceRegions(cleaned, scanRegions(cleaned, '<pre', '</pre', TAG), (inner) => {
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
