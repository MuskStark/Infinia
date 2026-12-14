/*
 * Card F2.7 acceptance: each of the four detail kinds renders once, content
 * beyond a render cap collapses to the "truncated" marker, the copy button
 * writes the full output to the clipboard, search rows open via
 * onOpenFile(path, line) and web links go through onOpenExternal(url)
 * without any direct navigation.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { MAX_DIFF_LINES, MAX_LINKS, MAX_MATCHES, MAX_OUTPUT_CHARS, ToolDetail } from './ToolDetail.js'
import type { ToolDetailData } from './types.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

const noop = (): void => {}

describe('file diff detail', () => {
  const detail: ToolDetailData = {
    kind: 'file-diff',
    path: 'src/auth.css',
    lines: [
      { kind: 'context', text: '.login {' },
      { kind: 'remove', text: 'border: #ddd;' },
      { kind: 'add', text: 'border-color: var(--border-strong);' },
    ],
  }

  it('renders the path and highlighted add/remove/context lines', () => {
    const { container } = render(<ToolDetail detail={detail} />)
    const root = container.querySelector('[data-part="tool-detail"]')
    expect(root?.getAttribute('data-kind')).toBe('file-diff')
    expect(screen.getByText('src/auth.css')).toBeTruthy()
    const added = container.querySelector('[data-kind="add"]')
    expect(added?.textContent).toBe('+ border-color: var(--border-strong);')
    expect(added?.className).toContain('--success')
    const removed = container.querySelector('[data-kind="remove"]')
    expect(removed?.textContent).toBe('- border: #ddd;')
    expect(removed?.className).toContain('--danger')
    expect(container.querySelector('[data-kind="context"]')?.textContent).toBe('  .login {')
  })

  it('switches to the full file and back when the caller supplies it', () => {
    const withFull: ToolDetailData = { ...detail, full: '.login {\n  color: red;\n}\n' }
    const { container } = render(<ToolDetail detail={withFull} />)
    const toFull = container.querySelector('[data-part="diff-toggle-full"]')
    if (toFull === null) throw new Error('full toggle missing')
    expect(container.querySelector('[data-part="diff-body"]')).not.toBeNull()
    fireEvent.click(toFull)
    expect(container.querySelector('[data-part="diff-body"]')).toBeNull()
    const full = container.querySelector('[data-part="diff-full"]')
    expect(full?.textContent).toContain('color: red;')
    expect(toFull.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(container.querySelector('[data-part="diff-toggle-diff"]') as Element)
    expect(container.querySelector('[data-part="diff-body"]')).not.toBeNull()
  })

  it('offers no full-file toggle and no truncation marker within the cap', () => {
    const { container } = render(<ToolDetail detail={detail} />)
    expect(container.querySelector('[data-part="diff-toggle-full"]')).toBeNull()
    expect(container.querySelector('[data-part="truncated"]')).toBeNull()
  })

  it('shows the truncated marker when the diff exceeds the line cap', () => {
    const bigLines = Array.from({ length: MAX_DIFF_LINES + 10 }, (_, i) => ({
      kind: 'context' as const,
      text: `line ${i}`,
    }))
    const { container } = render(<ToolDetail detail={{ ...detail, lines: bigLines }} />)
    expect(container.querySelectorAll('[data-part="diff-body"] [data-kind]')).toHaveLength(MAX_DIFF_LINES)
    expect(screen.getByText('已截断')).toBeTruthy()
  })
})

describe('command output detail', () => {
  it('renders the command, exit code and monospace output', () => {
    const detail: ToolDetailData = {
      kind: 'command-output',
      command: 'pnpm test -- auth',
      exitCode: 0,
      output: '3 passed',
    }
    const { container } = render(<ToolDetail detail={detail} />)
    expect(rootKind(container)).toBe('command-output')
    expect(screen.getByText('pnpm test -- auth')).toBeTruthy()
    expect(screen.getByText('退出码 0')).toBeTruthy()
    expect(container.querySelector('[data-part="exit-code"]')?.className).toContain('--success')
    expect(container.querySelector('[data-part="output-text"]')?.textContent).toBe('3 passed')
    expect(container.querySelector('[data-part="truncated"]')).toBeNull()
  })

  it('marks a non-zero exit code as danger', () => {
    const detail: ToolDetailData = {
      kind: 'command-output',
      command: 'pnpm test',
      exitCode: 3,
      output: '2 failed',
    }
    const { container } = render(<ToolDetail detail={detail} />)
    expect(screen.getByText('退出码 3')).toBeTruthy()
    expect(container.querySelector('[data-part="exit-code"]')?.className).toContain('--danger')
  })

  it('copies the full output to the clipboard and flips to 已复制', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    writeText.mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const detail: ToolDetailData = {
      kind: 'command-output',
      command: 'pnpm test',
      exitCode: 0,
      output: 'line1\nline2',
    }
    const { container } = render(<ToolDetail detail={detail} />)
    const button = container.querySelector('[data-part="copy-output"]')
    if (button === null) throw new Error('copy button missing')
    expect(button.textContent).toBe('复制')
    fireEvent.click(button)
    await act(async () => {})
    expect(writeText).toHaveBeenCalledWith('line1\nline2')
    expect(button.textContent).toBe('已复制')
  })

  it('shows the truncated marker past the char cap and honours a producer flag', () => {
    const long = 'x'.repeat(MAX_OUTPUT_CHARS + 1)
    const { container } = render(
      <ToolDetail detail={{ kind: 'command-output', command: 'c', exitCode: 0, output: long }} />,
    )
    expect(container.querySelector('[data-part="output-text"]')?.textContent?.length).toBe(MAX_OUTPUT_CHARS)
    expect(screen.getByText('已截断')).toBeTruthy()

    const { container: second } = render(
      <ToolDetail
        detail={{ kind: 'command-output', command: 'c', exitCode: 0, output: 'short', truncated: true }}
      />,
    )
    expect(second.querySelector('[data-part="truncated"]')).not.toBeNull()
    expect(second.querySelector('[data-part="output-text"]')?.textContent).toBe('short')
  })
})

describe('search result detail', () => {
  it('lists path:line rows and opens via onOpenFile(path, line)', () => {
    const onOpenFile = vi.fn()
    const detail: ToolDetailData = {
      kind: 'search',
      query: 'border: #ddd',
      matches: [
        { path: 'src/a.ts', line: 12, snippet: 'border: #ddd;' },
        { path: 'src/b.css', line: 3 },
      ],
    }
    const { container } = render(<ToolDetail detail={detail} onOpenFile={onOpenFile} />)
    expect(rootKind(container)).toBe('search')
    expect(screen.getByText('2 处匹配')).toBeTruthy()
    const first = container.querySelector('[data-part="search-match"][data-path="src/a.ts"]')
    if (first === null) throw new Error('first match missing')
    expect(first.getAttribute('data-line')).toBe('12')
    expect(first.textContent).toContain('src/a.ts:12')
    expect(first.textContent).toContain('border: #ddd;')
    fireEvent.click(first)
    expect(onOpenFile).toHaveBeenCalledWith('src/a.ts', 12)
  })

  it('shows the truncated marker past the match cap', () => {
    const matches = Array.from({ length: MAX_MATCHES + 5 }, (_, i) => ({
      path: `src/f${i}.ts`,
      line: i + 1,
    }))
    const { container } = render(<ToolDetail detail={{ kind: 'search', query: 'q', matches }} />)
    expect(container.querySelectorAll('[data-part="search-match"]')).toHaveLength(MAX_MATCHES)
    expect(screen.getByText('已截断')).toBeTruthy()
  })
})

describe('web content detail', () => {
  it('renders title, summary and link buttons that go through onOpenExternal', () => {
    const onOpenExternal = vi.fn()
    const detail: ToolDetailData = {
      kind: 'web',
      title: 'Tailwind — border-color',
      summary: 'The default border color changed in v4.',
      links: [
        { url: 'https://tailwindcss.com/docs/border-color', title: 'border-color docs' },
        { url: 'https://example.com/plain' },
      ],
    }
    const { container } = render(<ToolDetail detail={detail} onOpenExternal={onOpenExternal} />)
    expect(rootKind(container)).toBe('web')
    expect(screen.getByText('Tailwind — border-color')).toBeTruthy()
    expect(screen.getByText('The default border color changed in v4.')).toBeTruthy()
    expect(screen.getByText('链接')).toBeTruthy()
    // Links are buttons, never <a href>: no direct navigation.
    expect(container.querySelector('a')).toBeNull()
    const link = container.querySelector('[data-part="web-link"][data-url="https://tailwindcss.com/docs/border-color"]')
    if (link === null) throw new Error('link missing')
    expect(link.textContent).toBe('border-color docs')
    fireEvent.click(link)
    expect(onOpenExternal).toHaveBeenCalledWith('https://tailwindcss.com/docs/border-color')
    const plain = container.querySelector('[data-part="web-link"][data-url="https://example.com/plain"]')
    expect(plain?.textContent).toBe('https://example.com/plain')
  })

  it('shows the truncated marker past the link cap', () => {
    const links = Array.from({ length: MAX_LINKS + 3 }, (_, i) => ({ url: `https://x/${i}` }))
    const { container } = render(
      <ToolDetail detail={{ kind: 'web', title: 't', links }} onOpenExternal={noop} />,
    )
    expect(container.querySelectorAll('[data-part="web-link"]')).toHaveLength(MAX_LINKS)
    expect(screen.getByText('已截断')).toBeTruthy()
  })
})

function rootKind(container: HTMLElement): string | null {
  return container.querySelector('[data-part="tool-detail"]')?.getAttribute('data-kind') ?? null
}
