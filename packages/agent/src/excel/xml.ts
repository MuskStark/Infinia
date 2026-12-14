/**
 * Text-level XML scanning for xlsx parts (specs/excel/SPEC.md R26): no XML
 * parser — index/regex walking plus entity decoding only. Attribute values
 * and text content are entity-decoded; attributes are read by name because
 * the card does not guarantee entity order inside attribute values.
 */

const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
}

/** Decode one entity body (the text between `&` and `;`); null when unknown. */
function decodeEntityBody(body: string): string | null {
  if (body.startsWith('#')) {
    const hex = body.length > 1 && (body[1] === 'x' || body[1] === 'X')
    const digits = body.slice(hex ? 2 : 1)
    // 〔2026-12-13 补 · 代码审查〕a decimal reference takes digits only.
    if (!(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits) || digits.length === 0) return null
    const value = Number.parseInt(digits, hex ? 16 : 10)
    if (value < 0 || value > 0x10_ffff) return null
    try {
      return String.fromCodePoint(value)
    } catch {
      return null
    }
  }
  return NAMED_ENTITIES[body] ?? null
}

/** Decode the five XML entities plus numeric character references. */
export function decodeXml(text: string): string {
  if (!text.includes('&')) return text
  let out = ''
  let cursor = 0
  for (;;) {
    const ampersand = text.indexOf('&', cursor)
    if (ampersand === -1) break
    out += text.slice(cursor, ampersand)
    const semicolon = text.indexOf(';', ampersand + 1)
    if (semicolon === -1) break
    const decoded = decodeEntityBody(text.slice(ampersand + 1, semicolon))
    out += decoded ?? text.slice(ampersand, semicolon + 1)
    cursor = semicolon + 1
  }
  return out + text.slice(cursor)
}

/** Decoded attributes of one tag, by name. */
export type XmlAttrs = Record<string, string>

const ATTR_PATTERN = /([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** Parse the attribute text inside a tag into a decoded name → value map. */
export function parseAttrs(attrsText: string): XmlAttrs {
  const attrs: XmlAttrs = {}
  for (const match of attrsText.matchAll(ATTR_PATTERN)) {
    const name = match[1]
    if (name === undefined) continue
    attrs[name] = decodeXml(match[2] ?? match[3] ?? '')
  }
  return attrs
}

/** One scanned XML element: full source text, decoded attrs and inner text. */
export interface XmlElement {
  /** Full source text `<tag …>…</tag>` (or the self-closing tag verbatim). */
  text: string
  attrs: XmlAttrs
  /** Source text between the opening and closing tags ('' when empty). */
  inner: string
}

function escapeRegExp(tagName: string): string {
  return tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** End of an opening tag, honouring quoted attribute values. */
export function openingTagEnd(
  xml: string,
  start: number,
  limit: number,
): { end: number; selfClosing: boolean } | null {
  let quote: string | null = null
  for (let index = start; index < limit; index += 1) {
    const char = xml[index]
    if (quote !== null) {
      if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return { end: index + 1, selfClosing: xml[index - 1] === '/' }
    }
  }
  return null
}

/** Read the element starting at `start`; null when truncated before `limit`. */
function readElement(xml: string, tagName: string, start: number, limit: number): XmlElement | null {
  const open = openingTagEnd(xml, start, limit)
  if (open === null) return null
  const attrsEnd = open.end - (open.selfClosing ? 2 : 1)
  const attrsText = xml.slice(start + 1 + tagName.length, attrsEnd)
  if (open.selfClosing) {
    return { text: xml.slice(start, open.end), attrs: parseAttrs(attrsText), inner: '' }
  }
  const closeTag = `</${tagName}>`
  const closeStart = xml.indexOf(closeTag, open.end)
  if (closeStart === -1 || closeStart + closeTag.length > limit) return null
  return {
    text: xml.slice(start, closeStart + closeTag.length),
    attrs: parseAttrs(attrsText),
    inner: xml.slice(open.end, closeStart),
  }
}

/** All `tagName` elements in `xml[from..to)` in document order. */
export function scanElements(
  xml: string,
  tagName: string,
  from: number,
  to: number,
): XmlElement[] {
  const openTag = new RegExp(`<${escapeRegExp(tagName)}(?=[\\s/>])`, 'g')
  openTag.lastIndex = from
  const elements: XmlElement[] = []
  for (;;) {
    const match = openTag.exec(xml)
    if (match === null || match.index >= to) break
    const element = readElement(xml, tagName, match.index, to)
    if (element === null) break
    elements.push(element)
    openTag.lastIndex = element.text.length === 0 ? match.index + 1 : match.index + element.text.length
  }
  return elements
}

/** First `tagName` element in `xml`, or undefined. */
export function findElement(xml: string, tagName: string): XmlElement | undefined {
  return scanElements(xml, tagName, 0, xml.length)[0]
}

/** Concatenated, entity-decoded text of every `<t>` inside `xml[from..to)`. */
export function textOfTags(xml: string, from: number, to: number): string {
  let out = ''
  for (const element of scanElements(xml, 't', from, to)) out += decodeXml(element.inner)
  return out
}

/** One direct child element located by source span. */
export interface ChildSpan {
  name: string
  /** Source span of the whole element, opening tag to closing tag. */
  start: number
  end: number
}

/**
 * Direct child elements of the region `xml[from..to)`, in document order.
 * Depth-counting walk (comments, CDATA and processing instructions carry no
 * depth); a top-level element's inner content is skipped via its closing tag.
 */
export function topLevelChildren(xml: string, from: number, to: number): ChildSpan[] {
  const children: ChildSpan[] = []
  let depth = 0
  let index = from
  while (index < to) {
    const open = xml.indexOf('<', index)
    if (open === -1 || open >= to) break
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4)
      index = end === -1 ? to : end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9)
      index = end === -1 ? to : end + 3
      continue
    }
    if (xml.startsWith('<?', open)) {
      const end = xml.indexOf('?>', open + 2)
      index = end === -1 ? to : end + 2
      continue
    }
    if (xml[open + 1] === '/') {
      const end = xml.indexOf('>', open)
      index = end === -1 ? to : end + 1
      depth -= 1
      if (depth === 0 && children.length > 0) {
        const last = children[children.length - 1]
        if (last !== undefined) last.end = end === -1 ? to : end + 1
      }
      continue
    }
    const nameMatch = /^<([A-Za-z_:][-A-Za-z0-9_:.]*)/.exec(xml.slice(open, open + 128))
    const opened = openingTagEnd(xml, open, to)
    if (nameMatch === null || opened === null) break
    const name = nameMatch[1]
    if (name === undefined) break
    if (depth === 0) children.push({ name, start: open, end: opened.end })
    if (!opened.selfClosing) depth += 1
    index = opened.end
  }
  return children
}
