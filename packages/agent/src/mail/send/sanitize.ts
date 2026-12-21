import rawSanitizeHtml from 'sanitize-html'

/**
 * HTML sanitising and text extraction (specs/mail R19, E19): the allowlist
 * pass every outgoing HTML body goes through. Word HTML loses classes,
 * scripts and active URLs but keeps tables and basic formatting; inline
 * styles survive only as one of the twelve safe properties with a short,
 * inert value. `htmlToText` derives the plain-text body from the sanitized
 * markup block by block. Pure string work — no I/O.
 */

/** Tags a sanitized body may keep: formatting, structure and tables (E19). */
const ALLOWED_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
] as const

/** The twelve safe style properties (digest §10.15); everything else drops. */
const SAFE_STYLE_PROPERTIES = [
  'background-color',
  'border',
  'color',
  'font-size',
  'font-style',
  'font-weight',
  'line-height',
  'margin-left',
  'margin-right',
  'padding-left',
  'text-align',
  'text-decoration',
] as const

/** A style value is inert when short and free of URLs, expressions and script schemes. */
const SAFE_STYLE_VALUE = /^(?!.*(?:url\(|expression|javascript:))[\s\S]{0,80}$/i

/** Tags whose entire content disappears instead of surviving as text. */
const NON_TEXT_TAGS = ['script', 'style', 'head', 'noscript', 'textarea', 'option', 'title'] as const

/**
 * Sanitizes an HTML body (R19, E19): drops `class`/`id` and every attribute
 * except links (`href`, http/https/mailto only), images (`src`, same
 * schemes) and the filtered inline styles; scripts and their content go
 * entirely. Tables and `<b>` survive.
 */
export function sanitizeHtml(html: string): string {
  return rawSanitizeHtml(html, {
    allowedTags: [...ALLOWED_TAGS],
    allowedAttributes: {
      a: ['href'],
      img: ['src', 'alt'],
      '*': ['style'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedStyles: {
      '*': Object.fromEntries(
        SAFE_STYLE_PROPERTIES.map((property) => [property, [SAFE_STYLE_VALUE]]),
      ),
    },
    nonTextTags: [...NON_TEXT_TAGS],
  })
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** Decodes the entities a mail body plausibly carries; unknown ones stay. */
function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9A-Fa-f]+|#[0-9]+|[A-Za-z]+);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const codePoint = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10)
      if (Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint)
      }
      return match
    }
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named ?? match
  })
}

/** Closing block-level tags end a text line in the extracted plain text. */
const BLOCK_BOUNDARY =
  /<\/(?:p|div|h[1-6]|li|tr|table|thead|tbody|tfoot|caption|blockquote|pre|ul|ol|section|article|header|footer)\b[^>]*>/gi
const LINE_BREAK = /<(?:br|hr)\b[^>]*>/gi

/**
 * Extracts plain text from HTML (R17: the text body is derived from the
 * sanitized HTML when the plain text is empty): block elements and
 * `<br>`/`<hr>` end a line, remaining tags become separators, entities
 * decode and whitespace collapses — one line per block, no empty lines.
 */
export function htmlToText(html: string): string {
  const withoutInvisible = html.replace(/<(?:script|style|head|noscript|title)\b[^>]*>[\s\S]*?<\/(?:script|style|head|noscript|title)>/gi, '')
  const withBreaks = withoutInvisible.replace(BLOCK_BOUNDARY, '\n').replace(LINE_BREAK, '\n')
  const withoutTags = withBreaks.replace(/<[^>]*>/g, ' ')
  return decodeEntities(withoutTags)
    .replace(/[\t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n+/g, '\n')
    .trim()
}
