// Card F2.4 acceptance, component half: the four content kinds each render
// (plain markdown, code block, Mermaid fence, image), the code block copy
// button writes through the clipboard, the per-block wrap toggle flips state,
// and clicking a link never navigates — the default is prevented and
// Platform.openExternal receives the URL instead.
//
// Mermaid note: jsdom cannot run the upstream WASM diagram renderer, so the
// Mermaid case asserts the rendered block container, its header/actions chrome
// and the absence of the wrap toggle, not the diagram SVG itself.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Platform } from '@infinia/v2-client'
import { initI18n } from '../../i18n/index.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { Markdown } from './Markdown.js'

// R152: the reduced-motion hook is mocked at module level behind a mutable
// flag so the streaming typewriter tests can flip it without touching the
// other suites (the flag resets to the jsdom default `false` around them).
const reducedMotion = vi.hoisted(() => ({ value: false }))
vi.mock('../messages/useReducedMotion.js', () => ({
  useReducedMotion: (): boolean => reducedMotion.value,
}))

const writeText = vi.fn<(text: string) => Promise<void>>()

beforeAll(async () => {
  Object.defineProperty(globalThis.navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  // The upstream Mermaid pan-zoom viewer tracks visibility; jsdom lacks both
  // observers (same shims the sidebar tests need for Radix).
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    class IntersectionObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
    Object.defineProperty(globalThis, 'IntersectionObserver', {
      value: IntersectionObserverStub,
      configurable: true,
    })
  }
  await initI18n()
})

afterEach(cleanup)

beforeEach(() => {
  writeText.mockClear()
  // R151: the chat-preference family resets between tests (localStorage
  // persistence would otherwise bleed one test's choice into the next).
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

function createPlatformStub() {
  const openExternal = vi.fn<(url: string) => Promise<void>>()
  openExternal.mockResolvedValue(undefined)
  const platform: Platform = {
    pickFiles: async () => [],
    pickDirectory: async () => null,
    pickFilePath: async () => null,
    openExternal,
    revealInFolder: async () => false,
    copyText: async () => {},
    copyImageToClipboard: async () => {},
    notify: async () => {},
    windowControls: () => ({
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
    }),
    restartBackend: async () => {},
    checkForUpdate: async () => ({ available: false }),
    capabilities: () => ({ desktop: false, systemNotifications: false, updates: false }),
  }
  return { platform, openExternal }
}

describe('Markdown (F2.4)', () => {
  it('renders plain markdown text as heading and emphasis', () => {
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text={'# 标题\n\n正文 **加粗** 文字。'} platform={platform} />)

    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.textContent).toContain('标题')
    const strong = screen.getByText('加粗')
    expect(strong.getAttribute('data-streamdown')).toBe('strong')
    expect(strong.closest('p')?.textContent).toBe('正文 加粗 文字。')
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })

  it('renders a code block with the upstream copy button wired to the clipboard', async () => {
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'```ts\nconst answer = 42\n```'} platform={platform} />,
    )

    expect(container.querySelector('[data-streamdown="code-block"]')).not.toBeNull()
    const copyButton = container.querySelector('[data-streamdown="code-block-copy-button"]')
    if (copyButton === null) throw new Error('code block copy button did not render')
    fireEvent.click(copyButton)
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('const answer = 42\n')
    })
  })

  // Card U-D (Cherry CodeBlockView): the whole action toolbar — the upstream
  // copy/download group plus the per-block wrap/collapse toggles — is one
  // hover-revealed group in the header's right side. jsdom has no hover, so
  // the assertions pin the classes and attributes the chat-prefs.css rules
  // key on: `.infinia-code-toolbar-*` on our toggles, the upstream
  // `code-block-actions` group (positioned and faded by the CSS), and the
  // header band element the styles turn into the 32px flush band.
  it('hooks the code block header and hover-revealed toolbar (card U-D)', () => {
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'```ts\nconst answer = 42\n```'} platform={platform} />,
    )
    // The header band element exists with its language label inside.
    const header = container.querySelector('[data-streamdown="code-block-header"]')
    expect(header).not.toBeNull()
    expect(header?.querySelector('span')?.textContent).toBe('ts')
    // The upstream actions group is the hover/focus reveal target.
    const actions = container.querySelector('[data-streamdown="code-block-actions"]')
    expect(actions).not.toBeNull()
    expect(actions?.querySelector('[data-streamdown="code-block-copy-button"]')).not.toBeNull()
    expect(actions?.querySelector('[data-streamdown="code-block-download-button"]')).not.toBeNull()
    // The wrap toggle carries both toolbar hooks: the shared item class the
    // reveal rules key on and its header-row slot class.
    const wrap = screen.getByRole('button', { name: '切换代码块自动换行' })
    expect(wrap.className).toContain('infinia-code-toolbar-item')
    expect(wrap.className).toContain('infinia-code-toolbar-wrap')
    // No floating pill chrome left from the old top-11/top-20 buttons.
    expect(wrap.className).not.toContain('top-11')
    expect(wrap.className).not.toContain('top-20')
    expect(wrap.className).not.toContain('border-sidebar')
  })

  it('toggles wrapping per code block', () => {
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text={'```text\none long line\n```'} platform={platform} />)

    const block = container.querySelector('[data-infinia-code-wrap]')
    expect(block).not.toBeNull()
    expect(block?.getAttribute('data-infinia-code-wrap')).toBe('off')
    const toggle = screen.getByRole('button', { name: '切换代码块自动换行' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(block?.getAttribute('data-infinia-code-wrap')).toBe('on')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(block?.getAttribute('data-infinia-code-wrap')).toBe('off')
  })

  it('renders a Mermaid fence in the upstream block with its zoom chrome and no wrap toggle', async () => {
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'```mermaid\nflowchart TD\nA --> B\n```'} platform={platform} />,
    )

    // The diagram viewer is a lazy chunk: until it resolves, Suspense shows
    // the skeleton in place of the whole block. After it lands, the block
    // wrapper with the upstream pan-zoom/fullscreen/copy/download controls is
    // there (real SVG rendering is beyond jsdom; see file header). The chunk
    // load is I/O, not the behaviour under test: a loaded parallel run can
    // take longer than the default second, so wait for it patiently.
    await vi.waitFor(() => {
      expect(container.querySelector('[data-streamdown="mermaid-block"]')).not.toBeNull()
    }, { timeout: 15_000 })
    expect(container.querySelector('[data-streamdown="mermaid-block-actions"]')).not.toBeNull()
    // The Mermaid fence keeps the exact upstream passthrough: no Infinia
    // wrap wrapper, no wrap toggle button.
    expect(container.querySelector('[data-infinia-code-wrap]')).toBeNull()
    expect(screen.queryByRole('button', { name: '切换代码块自动换行' })).toBeNull()
  })

  it('renders images inline with alt text', () => {
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'![示例图片](https://example.com/pic.png)'} platform={platform} />,
    )

    expect(container.querySelector('[data-streamdown="image-wrapper"]')).not.toBeNull()
    const image = screen.getByRole('img', { name: '示例图片' })
    expect(image.getAttribute('src')).toBe('https://example.com/pic.png')
  })

  it('opens external links through the platform instead of navigating', () => {
    const { platform, openExternal } = createPlatformStub()
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<Markdown text={'[Cherry Studio](https://cherry-ai.com)'} platform={platform} />)

    const anchor = screen.getByRole('link', { name: 'Cherry Studio' })
    expect(anchor.getAttribute('target')).toBe('_blank')
    expect(anchor.getAttribute('rel')).toContain('noreferrer')
    expect(anchor.getAttribute('rel')).toContain('noopener')

    // dispatchEvent resolves false exactly when preventDefault was called.
    const allowedByDefault = fireEvent.click(anchor)
    expect(allowedByDefault).toBe(false)
    expect(openExternal).toHaveBeenCalledTimes(1)
    // The sanitized href is the normalized form of the source URL.
    expect(openExternal).toHaveBeenCalledWith('https://cherry-ai.com/')
    expect(openSpy).not.toHaveBeenCalled()

    openSpy.mockRestore()
  })

  it('keeps in-page anchor links as browser defaults', () => {
    const { platform, openExternal } = createPlatformStub()
    render(<Markdown text={'[跳转](#section)'} platform={platform} />)

    const anchor = screen.getByRole('link', { name: '跳转' })
    expect(anchor.getAttribute('target')).toBeNull()
    expect(anchor.getAttribute('rel')).toBeNull()

    const allowedByDefault = fireEvent.click(anchor)
    expect(allowedByDefault).toBe(true)
    expect(openExternal).not.toHaveBeenCalled()
  })
})

/*
 * Card U21 (specs/web/SPEC.md R151 · E271): the 数学公式/代码块 preferences
 * drive this surface live — math via the upstream `withMath` preset, the
 * line-number and fancy-block wrapper classes for chat-prefs.css, the wrap
 * default, and the per-block collapse toggle.
 */
describe('Markdown preferences (U21 · R151)', () => {
  it('renders single-dollar math with the preference on (the upstream default)', () => {
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'Euler: $e^{i\\pi} + 1 = 0$'} platform={platform} />,
    )
    expect(container.querySelector('.katex')).not.toBeNull()
  })

  it('renders single dollar signs as plain text with the preference off', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ mathSingleDollar: false })
    })
    const { platform } = createPlatformStub()
    const { container } = render(
      <Markdown text={'Euler: $e^{i\\pi} + 1 = 0$'} platform={platform} />,
    )
    expect(container.querySelector('.katex')).toBeNull()
    expect(container.textContent).toContain('$e^{i\\pi} + 1 = 0$')
  })

  it('carries the line-number and fancy-block choices on the wrapper class', () => {
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text={'正文'} platform={platform} />)
    const wrapper = container.querySelector('.markdown')
    expect(wrapper?.className).toContain('infinia-code-lines-off')
    expect(wrapper?.className).toContain('infinia-fancy-on')

    // The store change lands through React's act (no fireEvent here).
    act(() => {
      useChatPrefsStore.getState().setPrefs({ showLineNumbers: true, fancyBlock: false })
    })
    expect(wrapper?.className).toContain('infinia-code-lines-on')
    expect(wrapper?.className).toContain('infinia-fancy-off')
  })

  it('seeds the per-block wrap toggle from 代码块可换行', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ codeWrappable: true })
    })
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text={'```text\none long line\n```'} platform={platform} />)
    expect(container.querySelector('[data-infinia-code-wrap]')?.getAttribute('data-infinia-code-wrap')).toBe('on')
  })

  it('collapses tall code blocks behind an expand toggle when 代码块可折叠 is on', () => {
    const { platform } = createPlatformStub()
    const lines = Array.from({ length: 25 }, (_, index) => `line ${index + 1}`).join('\n')
    const { container } = render(
      <Markdown text={`\`\`\`text\n${lines}\n\`\`\``} platform={platform} />,
    )
    // The preference is off: no collapse wrapper, no toggle.
    expect(container.querySelector('.infinia-code-collapsed')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开' })).toBeNull()

    act(() => {
      useChatPrefsStore.getState().setPrefs({ codeCollapsible: true })
    })
    const toggle = screen.getByRole('button', { name: '展开' })
    expect(container.querySelector('.infinia-code-collapsed')).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.className).toContain('infinia-code-toolbar-item')
    expect(toggle.className).toContain('infinia-code-toolbar-collapse')
    fireEvent.click(toggle)
    // Expanded: the collapsed class leaves the wrapper.
    expect(container.querySelector('.infinia-code-collapsed')).toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: '收起' })).toBeTruthy()
  })

  it('never collapses a short code block', () => {
    act(() => {
      useChatPrefsStore.getState().setPrefs({ codeCollapsible: true })
    })
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text={'```text\nonly one\n```'} platform={platform} />)
    expect(container.querySelector('.infinia-code-collapsed')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开' })).toBeNull()
  })
})

/*
 * Card R152: while a message body is still arriving it renders through the
 * upstream streaming renderer, whose animate plugin stamps the animated words
 * with `data-sd-animate` (the keyframes come from streamdown/styles.css,
 * loaded via @infinia/v2-ui/styles.css). Settled text keeps the static
 * renderer, so the same source must not carry the marker.
 */
describe('streaming typewriter (R152)', () => {
  beforeEach(() => {
    reducedMotion.value = false
  })

  afterEach(() => {
    reducedMotion.value = false
  })

  it('animates arriving text while streaming', () => {
    const { platform } = createPlatformStub()
    const view = render(<Markdown text="Hello wor" platform={platform} streaming />)
    view.rerender(<Markdown text="Hello wor world, how are you today" platform={platform} streaming />)
    expect(view.container.querySelectorAll('[data-sd-animate]').length).toBeGreaterThanOrEqual(1)
  })

  it('renders settled text statically with content identical to the streaming body', () => {
    const { platform } = createPlatformStub()
    const streaming = render(<Markdown text="Hello wor" platform={platform} streaming />)
    streaming.rerender(<Markdown text="Hello wor world, how are you today" platform={platform} streaming />)
    const streamingText = streaming.container.textContent

    const settled = render(
      <Markdown text="Hello wor world, how are you today" platform={platform} streaming={false} />,
    )
    expect(settled.container.querySelectorAll('[data-sd-animate]')).toHaveLength(0)
    expect(settled.container.textContent).toBe(streamingText)
  })

  it('defaults to the static renderer when streaming is not set', () => {
    const { platform } = createPlatformStub()
    const { container } = render(<Markdown text="Hello world" platform={platform} />)
    expect(container.querySelectorAll('[data-sd-animate]')).toHaveLength(0)
  })

  it('drops the animation under prefers-reduced-motion', () => {
    reducedMotion.value = true
    const { platform } = createPlatformStub()
    const view = render(<Markdown text="Hello wor" platform={platform} streaming />)
    view.rerender(<Markdown text="Hello wor world, how are you today" platform={platform} streaming />)
    expect(view.container.querySelectorAll('[data-sd-animate]')).toHaveLength(0)
  })
})
