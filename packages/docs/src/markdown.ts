import type { HeadingId } from './model.js'

/**
 * The deliberately small Markdown subset the docs site renders — headings,
 * paragraphs, (nested) unordered lists, ordered lists, fenced code blocks,
 * links, inline code and bold. No tables, no images, no raw HTML: page
 * content stays inside the generator's closed vocabulary so the link check
 * and the content checks see everything. Everything is HTML-escaped; raw
 * HTML in source text can never reach the output.
 */

/** GitHub-style heading slug: lowercase, spaces to dashes, punctuation off. */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Inline rendering on ALREADY-escaped text: inline code, links and bold.
 * Runs after escaping so plain text can never inject markup.
 */
function renderInline(escaped: string): string {
  let result = escaped
  // Inline code first; its content is protected by a placeholder swap so
  // later rules cannot touch it.
  const codes: string[] = []
  result = result.replace(/`([^`]+)`/g, (_match, code: string) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })
  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  result = result.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, text: string, href: string) => {
    return `<a href="${href}">${text}</a>`
  })
  result = result.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => {
    return `<code>${codes[Number(index)] ?? ''}</code>`
  })
  return result
}

interface Block {
  html: string
}

function paragraph(lines: string[]): Block {
  return { html: `<p>${renderInline(escapeHtml(lines.join(' ')))}</p>` }
}

function heading(level: number, text: string): Block {
  const plain = text.trim()
  const id = headingSlug(plain)
  return { html: `<h${level} id="${id}">${renderInline(escapeHtml(plain))}</h${level}>` }
}

/** One list item's text plus its nested item texts (one level deep). */
interface ListItem {
  text: string
  nested: string[]
}

function renderList(items: ListItem[], ordered: boolean): Block {
  const tag = ordered ? 'ol' : 'ul'
  const body = items
    .map((item) => {
      const nested =
        item.nested.length === 0 ? '' : `<ul>${item.nested.map((text) => `<li>${text}</li>`).join('')}</ul>`
      return `<li>${item.text}${nested}</li>`
    })
    .join('')
  return { html: `<${tag}>${body}</${tag}>` }
}

/**
 * Renders the markdown subset to HTML fragments (no page shell). Headings
 * are collected for anchor validation. Unknown constructs degrade to plain
 * paragraphs — the content checks, not the parser, decide what is allowed.
 */
export function renderMarkdown(source: string): { html: string; headings: HeadingId[] } {
  const lines = source.split('\n')
  const blocks: Block[] = []
  const headings: HeadingId[] = []
  let paragraph_: string[] = []
  let list: { items: ListItem[]; ordered: boolean } | null = null

  const flushParagraph = (): void => {
    if (paragraph_.length > 0) {
      blocks.push(paragraph(paragraph_))
      paragraph_ = []
    }
  }
  const flushList = (): void => {
    if (list !== null) {
      blocks.push(renderList(list.items, list.ordered))
      list = null
    }
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()

    // Fenced code block: consume verbatim until the closing fence.
    const fence = /^```(\w*)$/.exec(trimmed)
    if (fence !== null) {
      flushParagraph()
      flushList()
      const code: string[] = []
      index += 1
      for (; index < lines.length; index++) {
        const codeLine = lines[index] ?? ''
        if ((codeLine ?? '').trim() === '```') break
        code.push(codeLine)
      }
      blocks.push({ html: `<pre><code>${escapeHtml(code.join('\n'))}</code></pre>` })
      continue
    }

    if (trimmed === '') {
      flushParagraph()
      flushList()
      continue
    }

    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed)
    if (headingMatch !== null) {
      flushParagraph()
      flushList()
      const level = headingMatch[1]!.length
      const text = headingMatch[2]!.trim()
      headings.push({ id: headingSlug(text), text })
      blocks.push(heading(level, text))
      continue
    }

    const nestedItem = /^\s{2,}[-*]\s+(.*)$/.exec(line)
    if (nestedItem !== null && list !== null && !list.ordered) {
      flushParagraph()
      const parent = list.items[list.items.length - 1]
      if (parent !== undefined) parent.nested.push(renderInline(escapeHtml(nestedItem[1]!.trim())))
      continue
    }

    const unordered = /^[-*]\s+(.*)$/.exec(trimmed)
    if (unordered !== null) {
      flushParagraph()
      if (list !== null && list.ordered) flushList()
      list = list ?? { items: [], ordered: false }
      list.ordered = false
      list.items.push({ text: renderInline(escapeHtml(unordered[1]!.trim())), nested: [] })
      continue
    }

    const ordered = /^\d+\.\s+(.*)$/.exec(trimmed)
    if (ordered !== null) {
      flushParagraph()
      if (list !== null && !list.ordered) flushList()
      list = list ?? { items: [], ordered: true }
      list.ordered = true
      list.items.push({ text: renderInline(escapeHtml(ordered[1]!.trim())), nested: [] })
      continue
    }

    if (/^---+$/.test(trimmed)) {
      flushParagraph()
      flushList()
      blocks.push({ html: '<hr>' })
      continue
    }

    flushList()
    paragraph_.push(trimmed)
  }
  flushParagraph()
  flushList()

  return { html: blocks.map((block) => block.html).join('\n'), headings }
}

/** Visible text of a rendered page: markup and fences stripped. */
export function visibleText(source: string): string {
  const withoutCode = source.replace(/```[\s\S]*?```/g, ' ')
  return withoutCode
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .trim()
}
