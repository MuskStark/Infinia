/**
 * Client-side HTML sanitiser for the compose editor and its preview (specs/mail R33, E19).
 * Allowlist-based over a DOMParser tree — the same rules the server applies again (R17),
 * run here for what the preview shows. Also derives the plain-text body (R17: 纯文本抽取).
 */

const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'meta', 'link', 'title', 'head', 'noscript'])

const KEEP_TAG = new Set([
  'p',
  'div',
  'span',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'a',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'br',
  'blockquote',
  'pre',
  'code',
])

const KEEP_STYLE_PROPERTY = new Set(['color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'text-align'])

const SAFE_URL = /^(https?:|mailto:)/i

/** Style values longer than this are dropped (E19: 值 ≤ 80 字符). */
const MAX_STYLE_VALUE = 80

function isUnsafeStyleValue(value: string): boolean {
  const lowered = value.toLowerCase()
  return lowered.length > MAX_STYLE_VALUE || lowered.includes('url(') || lowered.includes('expression') || lowered.includes('javascript:')
}

/** A `style` attribute survives only when every declaration is allowlisted (E19). */
function safeStyle(value: string): string | null {
  const declarations = value
    .split(';')
    .map(declaration => declaration.trim())
    .filter(declaration => declaration !== '')
  const kept: string[] = []
  for (const declaration of declarations) {
    const colon = declaration.indexOf(':')
    if (colon <= 0) return null
    const property = declaration.slice(0, colon).trim().toLowerCase()
    const propertyValue = declaration.slice(colon + 1).trim()
    if (!KEEP_STYLE_PROPERTY.has(property)) return null
    if (propertyValue === '' || isUnsafeStyleValue(propertyValue)) return null
    kept.push(`${property}: ${propertyValue}`)
  }
  return kept.length > 0 ? kept.join('; ') : null
}

/** A `href` survives only with an http/https/mailto scheme; controls inside the URL are stripped first. */
function safeHref(value: string): string | null {
  const cleaned = value.replace(/[\t\r\n]/g, '')
  return SAFE_URL.test(cleaned.trim()) ? cleaned : null
}

function sanitizeElement(element: Element): Node | null {
  const tag = element.tagName.toLowerCase()
  if (DROP_WITH_CONTENT.has(tag)) return null
  if (!KEEP_TAG.has(tag)) return unwrap(element)

  const clone = element.ownerDocument.createElement(tag)
  for (const attribute of [...element.attributes]) {
    if (attribute.name === 'style') {
      const style = safeStyle(attribute.value)
      if (style !== null) clone.setAttribute('style', style)
      continue
    }
    if (attribute.name === 'href' && tag === 'a') {
      const href = safeHref(attribute.value)
      if (href !== null) clone.setAttribute('href', href)
      continue
    }
    // class, on*, and every other attribute is dropped (E19).
  }
  clone.append(...sanitizeChildren(element))
  return clone
}

function unwrap(element: Element): Node | null {
  const fragment = element.ownerDocument.createDocumentFragment()
  fragment.append(...sanitizeChildren(element))
  return fragment
}

function sanitizeChildren(node: Node): Node[] {
  const doc = node.ownerDocument
  if (doc === null) return []
  const out: Node[] = []
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3 /* text */) {
      out.push(doc.createTextNode(child.nodeValue ?? ''))
    } else if (child.nodeType === 1 /* element */) {
      const sanitized = sanitizeElement(child as Element)
      if (sanitized !== null) out.push(sanitized)
    } else if (child.nodeType === 8 /* comment */) {
      // comments are dropped
    } else {
      out.push(child.cloneNode(true))
    }
  }
  return out
}

/** Parses and sanitises `html`, returning the sanitised nodes of the parsed body. */
export function sanitizeNodes(html: string): Node[] {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  return sanitizeChildren(parsed.body)
}

/** Sanitises to a string (for the draft, the send, and the editor's emitted HTML). */
export function sanitizeHtml(html: string): string {
  const container = document.createElement('div')
  container.append(...sanitizeNodes(html))
  return container.innerHTML
}

/** Mounts the sanitised tree of `html` into `target` — the preview never re-parses a
 * serialised string, it adopts the nodes that just went through the allowlist. */
export function mountSanitized(html: string, target: Element): void {
  target.replaceChildren(...sanitizeNodes(html))
}

const BLOCK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'li', 'blockquote', 'pre', 'tr', 'table'])

/** Derives the plain-text body from sanitised HTML: blocks end a line, `br` breaks one (R17). */
export function htmlToText(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const lines: string[] = []
  let line = ''
  const walk = (node: Node): void => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        line += (child.nodeValue ?? '').replace(/\s+/g, ' ')
      } else if (child.nodeType === 1) {
        const tag = (child as Element).tagName.toLowerCase()
        if (tag === 'br') {
          lines.push(line)
          line = ''
          continue
        }
        const before = line
        walk(child)
        if (tag === 'td' || tag === 'th') {
          line += '\t'
        } else if (BLOCK_TAGS.has(tag) && (line !== before || (child as Element).textContent === '')) {
          lines.push(line)
          line = ''
        }
      }
    }
  }
  walk(parsed.body)
  if (line !== '') lines.push(line)
  return lines.map(text => text.trim()).join('\n').trim()
}
