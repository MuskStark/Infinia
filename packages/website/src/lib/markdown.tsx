import type { ReactNode } from 'react'

/*
 * The minimum Markdown the website renders (specs/website R17): headings,
 * the two list kinds, paragraphs, inline code, fenced code blocks, links,
 * bold and italic. It builds React elements from a line-by-line parse —
 * there is no HTML sink, so raw HTML in a description shows up as the text
 * it is, and a link leaves the page only on an http(s) URL.
 */

export interface MarkdownProps {
  markdown: string
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; language: string; code: string }
  | { kind: 'list'; ordered: boolean; items: string[] }

const FENCE = /^```([\w-]*)\s*$/

function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = []
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let index = 0
  let paragraph: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') })
    paragraph = []
  }
  const flushList = (): void => {
    if (list === null) return
    blocks.push({ kind: 'list', ordered: list.ordered, items: list.items })
    list = null
  }
  const flushAll = (): void => {
    flushParagraph()
    flushList()
  }

  while (index < lines.length) {
    const line = lines[index] ?? ''
    const fence = FENCE.exec(line)
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line)
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line)

    if (fence !== null) {
      flushAll()
      const language = fence[1] ?? ''
      const code: string[] = []
      index += 1
      while (index < lines.length && !FENCE.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '')
        index += 1
      }
      blocks.push({ kind: 'code', language, code: code.join('\n') })
      index += 1
      continue
    }
    if (heading !== null) {
      flushAll()
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' })
    } else if (bullet !== null || numbered !== null) {
      flushParagraph()
      const item = bullet !== null ? bullet[1] : (numbered?.[1] ?? '')
      if (list === null) list = { ordered: numbered !== null, items: [] }
      list.items.push(item ?? '')
    } else if (line.trim() === '') {
      flushAll()
    } else {
      flushList()
      paragraph.push(line)
    }
    index += 1
  }
  flushAll()
  return blocks
}

/** The link targets that may become anchors; everything else stays text. */
export function isSafeLink(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

interface InlineToken {
  kind: 'text' | 'code' | 'bold' | 'italic' | 'link'
  text: string
  href?: string
}

const INLINE_PATTERN = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g

function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let cursor = 0
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const at = match.index
    if (at > cursor) tokens.push({ kind: 'text', text: text.slice(cursor, at) })
    const [whole, code, bold, italic, label, href] = match
    if (code !== undefined) tokens.push({ kind: 'code', text: code })
    else if (bold !== undefined) tokens.push({ kind: 'bold', text: bold })
    else if (italic !== undefined) tokens.push({ kind: 'italic', text: italic })
    else if (label !== undefined && href !== undefined && isSafeLink(href)) tokens.push({ kind: 'link', text: label, href })
    else tokens.push({ kind: 'text', text: whole })
    cursor = at + whole.length
  }
  if (cursor < text.length) tokens.push({ kind: 'text', text: text.slice(cursor) })
  return tokens
}

function renderInline(text: string): ReactNode[] {
  return parseInline(text).map((token, position) => {
    switch (token.kind) {
      case 'code':
        return (
          <code key={position} className="rounded-sm bg-[color:var(--bg-muted)] px-1.5 py-0.5 font-[family-name:var(--mono)] text-[0.9em]">
            {token.text}
          </code>
        )
      case 'bold':
        return <strong key={position}>{token.text}</strong>
      case 'italic':
        return <em key={position}>{token.text}</em>
      case 'link':
        return (
          <a key={position} href={token.href} target="_blank" rel="noopener noreferrer" className="text-[color:var(--info)] underline underline-offset-4">
            {token.text}
          </a>
        )
      default:
        return token.text
    }
  })
}

/**
 * Renders package descriptions. A `#` heading in the Markdown becomes an
 * `<h2>`: the page already owns the `<h1>`, so every heading moves down one
 * level and never past `<h6>`.
 */
export function Markdown({ markdown }: MarkdownProps) {
  return (
    <div className="space-y-4 text-base leading-7">
      {parseBlocks(markdown).map((block, position) => {
        switch (block.kind) {
          case 'heading': {
            const level = Math.min(6, block.level + 1)
            const Tag = `h${level}` as 'h2'
            return <Tag key={position}>{renderInline(block.text)}</Tag>
          }
          case 'code':
            return (
              <pre key={position} className="overflow-x-auto rounded-xl border border-[color:var(--border)] bg-[color:var(--bg-subtle)] p-4">
                <code className="font-[family-name:var(--mono)] text-sm">{block.code}</code>
              </pre>
            )
          case 'list': {
            const Tag = block.ordered ? 'ol' : 'ul'
            return (
              <Tag key={position} className={block.ordered ? 'list-decimal pl-6' : 'list-disc pl-6'}>
                {block.items.map((item, itemPosition) => (
                  <li key={itemPosition}>{renderInline(item)}</li>
                ))}
              </Tag>
            )
          }
          default:
            return <p key={position}>{renderInline(block.text)}</p>
        }
      })}
    </div>
  )
}
