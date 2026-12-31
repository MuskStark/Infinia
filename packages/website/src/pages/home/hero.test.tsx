import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CANVAS_NODES, SHEET_MIN_WIDTH_QUERY } from '../../components/hero/canvas.js'
import { App } from '../../App.js'
import { MESSAGES } from '../../i18n/index.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The first screen (specs/website「首页 v4」R48, R49, E34): a dot-grid sheet
 * filling the viewport with a LEFT-aligned text block and, instead of a
 * screenshot, the code-drawn workflow canvas — six nodes in run order, four
 * honey walked edges and one dashed pending edge ending at the paused node,
 * plus the note card and the copilot bar. Below 1180px the same canvas is a
 * framed window under the text (R49's compact 740x700 system). Layout
 * examples read the rendered class names; real pixels are the walkthrough.
 */

const ALPHA: SiteBootstrap = {
  config: {
    ...DEFAULT_SITE_CONFIG,
    release: { version: '0.2.0-alpha.2', publishedAt: '2026-12-24', assets: [] },
  },
  account: null,
}

const NO_RELEASE: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

const ORIGINAL_MATCH_MEDIA = window.matchMedia

/**
 * jsdom has no viewport; the stub pins the layout the canvas renders (the
 * media query of R49's breakpoint, everything else unmatched).
 */
function pinViewport(width: number): void {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: query === SHEET_MIN_WIDTH_QUERY ? width >= 1180 : false,
    media: query,
    onchange: null,
    addListener(): void {},
    removeListener(): void {},
    addEventListener(): void {},
    removeEventListener(): void {},
    dispatchEvent: () => false,
  })
}

function mount(bootstrap: SiteBootstrap, width: number) {
  // The stored choice pins the language: jsdom's browser language is en-US.
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', '/')
  pinViewport(width)
  return render(<App bootstrap={bootstrap} />)
}

beforeEach(() => {
  window.matchMedia = ORIGINAL_MATCH_MEDIA
})

afterEach(() => {
  window.matchMedia = ORIGINAL_MATCH_MEDIA
  localStorage.clear()
})

describe('E34 the first screen is the canvas, not a screenshot', () => {
  it('renders no hero shot and no high-priority image', () => {
    const { container } = mount(ALPHA, 1280)
    const main = screen.getByRole('main')
    expect(main.querySelectorAll('img[data-part="hero-shot"]')).toHaveLength(0)
    expect(main.querySelectorAll('img[fetchpriority="high"]')).toHaveLength(0)
    expect(container.querySelector('[data-part="hero-caption"]')).toBeNull()
    // No signpost in the hero (R48); the feature rows below keep theirs (R50,
    // a later card).
    expect(container.querySelector('.hero-sheet')?.querySelectorAll('[data-part="scene-tag"]')).toHaveLength(0)
  })

  it('renders exactly one canvas illustration, labelled for assistive tech', () => {
    const { container } = mount(ALPHA, 1280)
    const canvases = screen.getByRole('main').querySelectorAll('[data-part="hero-canvas"]')
    expect(canvases).toHaveLength(1)
    const canvas = canvases[0]
    expect(canvas?.getAttribute('role')).toBe('img')
    expect(canvas?.getAttribute('aria-label')).toBe(MESSAGES.zh['canvas.aria'])
    // Everything inside is illustration: hidden from the accessibility tree.
    expect(canvas?.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelectorAll('[role="tablist"]')).toHaveLength(0)
  })

  it('walks the six nodes in order, with the paused and queued states', () => {
    mount(ALPHA, 1280)
    const canvas = screen.getByRole('main').querySelector('[data-part="hero-canvas"]')
    const nodes = canvas?.querySelectorAll('[data-node]') ?? []
    expect([...nodes].map((node) => node.getAttribute('data-node'))).toEqual([
      'run',
      'read',
      'draft',
      'cond',
      'warn',
      'write',
    ])
    const byId = new Map([...nodes].map((node) => [node.getAttribute('data-node'), node]))
    expect(byId.get('warn')?.getAttribute('data-state')).toBe('paused')
    expect(byId.get('warn')?.className).toContain('canvas-node-paused')
    expect(byId.get('write')?.getAttribute('data-state')).toBe('queued')
    expect(byId.get('write')?.className).toContain('canvas-node-queued')
    for (const idle of ['run', 'read', 'draft', 'cond']) {
      expect(byId.get(idle)?.getAttribute('data-state')).toBeNull()
    }
  })

  it('draws four honey walked edges and one dashed pending edge on the sheet', () => {
    mount(ALPHA, 1280)
    const canvas = screen.getByRole('main').querySelector('[data-part="hero-canvas"]')
    const edges = canvas?.querySelectorAll('[data-edge]') ?? []
    expect(edges).toHaveLength(5)
    expect([...edges].filter((edge) => edge.getAttribute('data-edge') === 'walked')).toHaveLength(4)
    expect([...edges].filter((edge) => edge.getAttribute('data-edge') === 'pending')).toHaveLength(1)
    const svg = canvas?.querySelector('svg')
    expect(svg?.getAttribute('preserveAspectRatio')).toBe('none')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 1440 836')
  })

  it('carries the note card and the non-interactive copilot bar', () => {
    mount(ALPHA, 1280)
    const canvas = screen.getByRole('main').querySelector('[data-part="hero-canvas"]')
    expect(canvas?.textContent).toContain('备注')
    expect(canvas?.textContent).toContain('发布步骤在商店条目更新前，先人工过一遍摘要')
    expect(canvas?.textContent).toContain('跟随默认')
    expect(canvas?.textContent).toContain('描述你想要的流程…')
    // The illustration offers no controls: no input, button or link inside.
    expect(canvas?.querySelectorAll('input, button, a')).toHaveLength(0)
  })
})

describe('E34 the ink-neutral first screen', () => {
  it('left-aligns the headline and never centres it', () => {
    const { container } = mount(ALPHA, 1280)
    const heading = container.querySelector('h1')
    expect(heading?.textContent).toBe('功能齐全的 AI 工作台，重复的事交给工作流。')
    expect(heading?.className).not.toContain('text-center')
    expect(heading?.closest('.hero-copy')).not.toBeNull()
  })

  it('paints the primary button with the ink token and no accent', () => {
    mount(ALPHA, 1280)
    const cta = within(screen.getByRole('main')).getByRole('link', { name: /下载 Infinia/ })
    expect(cta.getAttribute('data-part')).toBe('hero-cta')
    expect(cta.getAttribute('href')).toBe('/download')
    for (const token of ['bg-[color:var(--text)]', 'text-[color:var(--bg)]']) {
      expect(cta.className).toContain(token)
    }
    expect(cta.className).not.toContain('var(--accent)')
  })
})

describe('E34 the version lives in the meta line, not the button', () => {
  it('shows v0.2.0-alpha.2 in the mono meta line only', () => {
    mount(ALPHA, 1280)
    const main = screen.getByRole('main')
    const version = within(main).getByText('v0.2.0-alpha.2')
    expect(version.className).toContain('font-mono')
    const cta = within(main).getByRole('link', { name: /下载 Infinia/ })
    expect(cta.textContent).not.toContain('v0.2.0-alpha.2')
  })

  it('drops the whole version item when no release is configured', () => {
    mount(NO_RELEASE, 1280)
    expect(screen.queryByText('v0.2.0-alpha.2')).toBeNull()
    expect(screen.getByText('macOS · Windows · Linux')).toBeTruthy()
    expect(screen.getByText('AGPL-3.0 开源')).toBeTruthy()
  })
})

describe('R48 the measured left-aligned text block', () => {
  it('sets the Chinese headline measure of R48', () => {
    const { container } = mount(ALPHA, 1280)
    const heading = container.querySelector('h1')
    for (const token of ['text-[48px]', 'font-bold', 'leading-[1.2]', 'tracking-normal']) {
      expect(heading?.className).toContain(token)
    }
  })

  it('pairs the subtitle 20px under the headline in the muted tone', () => {
    const { container } = mount(ALPHA, 1280)
    const subtitle = container.querySelector('h1')?.nextElementSibling
    expect(subtitle?.textContent).toBe(
      '对话、技能、MCP、插件与应用，市面上 AI 工作平台有的功能这里都有。把固定重复的事编成工作流：每一步按画布执行，该停就停，结果每次一致。',
    )
    for (const token of ['mt-5', 'text-base', 'leading-[1.75]', 'text-[color:var(--text-2)]']) {
      expect(subtitle?.className).toContain(token)
    }
  })

  it('lays the CTA row 32px under the subtitle with the R34 buttons', () => {
    mount(ALPHA, 1280)
    const main = screen.getByRole('main')
    const cta = within(main).getByRole('link', { name: /下载 Infinia/ })
    expect(cta.parentElement?.className).toContain('mt-8')
    for (const token of ['h-[52px]', 'rounded-[14px]']) {
      expect(cta.className).toContain(token)
    }
    // The store button leads to the store feature section of this page.
    const store = within(main).getByRole('link', { name: '插件商店' })
    expect(store.getAttribute('href')).toBe('#store')
    for (const token of ['h-[52px]', 'rounded-[14px]', 'border']) {
      expect(store.className).toContain(token)
    }
  })

  it('stages the one entrance: headline first, subtitle and CTA delayed by 60ms each (R54)', () => {
    const { container } = mount(ALPHA, 1280)
    const heading = container.querySelector('h1')
    const subtitle = heading?.nextElementSibling
    const actions = subtitle?.nextElementSibling
    expect(heading?.className).toContain('hero-rise')
    expect(subtitle?.className).toContain('hero-rise-1')
    expect(actions?.className).toContain('hero-rise-2')
  })
})

describe('R49 the canvas coordinates of the sheet and the compact window', () => {
  it('places the six nodes at the numbers of the 1440x836 system', () => {
    expect(CANVAS_NODES.map((node) => [node.id, node.sheet.x, node.sheet.y])).toEqual([
      ['run', 120, 690],
      ['read', 400, 610],
      ['draft', 680, 520],
      ['cond', 960, 450],
      ['warn', 1180, 310],
      ['write', 1180, 590],
    ])
  })

  it('renders sheet nodes horizontally proportional and vertically in pixels', () => {
    mount(ALPHA, 1280)
    const main = screen.getByRole('main')
    const run = main.querySelector<HTMLElement>('[data-node="run"]')
    expect(Number.parseFloat(run?.style.left ?? '')).toBeCloseTo((120 / 1440) * 100, 1)
    expect(run?.style.top).toBe('690px')
    const warn = main.querySelector<HTMLElement>('[data-node="warn"]')
    expect(Number.parseFloat(warn?.style.left ?? '')).toBeCloseTo((1180 / 1440) * 100, 1)
    expect(warn?.style.top).toBe('310px')
  })

  it('keeps the compact canvas on the 740x700 system with warn clear of the right edge', () => {
    expect(CANVAS_NODES.map((node) => [node.id, node.compact.x, node.compact.y])).toEqual([
      ['run', 12, 396],
      ['read', 192, 312],
      ['draft', 380, 260],
      ['cond', 560, 296],
      ['warn', 546, 88],
      ['write', 494, 470],
    ])
    // Right-anchored below 700px, the left side crops: the paused node must
    // stay fully on the 740-wide stage (R49).
    const warn = CANVAS_NODES.find((node) => node.id === 'warn')
    expect((warn?.compact.x ?? 0) + 176).toBeLessThanOrEqual(740)
  })
})

describe('R49 below 1180px the canvas is the framed window under the text', () => {
  it('renders the window bar with its title, saved note and three links', () => {
    mount(ALPHA, 760)
    expect(screen.getByText('发布摘要流水线')).toBeTruthy()
    expect(screen.getByText('6 个节点 · 已保存')).toBeTruthy()
    expect(screen.getByText('运行记录')).toBeTruthy()
    expect(screen.getByText('工作流设置')).toBeTruthy()
    expect(screen.getByText('试运行')).toBeTruthy()
    const lights = document.querySelectorAll('.canvas-lights i')
    expect(lights).toHaveLength(3)
  })

  it('carries the same six nodes on the compact stage', () => {
    mount(ALPHA, 760)
    const canvas = screen.getByRole('main').querySelector('[data-part="hero-canvas"]')
    const nodes = canvas?.querySelectorAll('[data-node]') ?? []
    expect([...nodes].map((node) => node.getAttribute('data-node'))).toEqual([
      'run',
      'read',
      'draft',
      'cond',
      'warn',
      'write',
    ])
    expect(nodes[4]?.getAttribute('data-state')).toBe('paused')
    const svg = canvas?.querySelector('svg')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 740 700')
  })
})

describe('the canvas copy exists in both languages', () => {
  it('gives every canvas key a non-empty English string', () => {
    const keys = Object.keys(MESSAGES.zh).filter((key) => key.startsWith('canvas.'))
    expect(keys.length).toBeGreaterThanOrEqual(24)
    for (const key of keys) {
      expect(MESSAGES.en[key as keyof typeof MESSAGES.en], key).toBeTruthy()
    }
  })

  it('speaks the exact strings of the spec', () => {
    expect(MESSAGES.zh['canvas.label.match']).toBe('匹配')
    expect(MESSAGES.zh['canvas.label.nomatch']).toBe('不匹配')
    expect(MESSAGES.zh['canvas.node.warn.status']).toBe('暂停 · 等待批准')
    expect(MESSAGES.en['canvas.node.warn.status']).toBe('waiting for approval')
    expect(MESSAGES.en['canvas.node.run.status']).toBe('2 of 2 inputs set')
    expect(MESSAGES.en['canvas.window.sub']).toBe('6 nodes · saved')
    expect(MESSAGES.en['canvas.label.nomatch']).toBe("doesn't match")
    expect(MESSAGES.en['canvas.copilot.placeholder']).toBe('Describe the flow you want…')
  })
})
