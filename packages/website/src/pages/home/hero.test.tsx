import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The first screen (specs/website R41, E29): a centred text block — measured
 * headline, subtitle, the honey primary button with the release version, the
 * bordered store button beside it, the meta line — followed by ONE workflow
 * window shot with its caption. No tab strip, no switching. Layout examples
 * read the rendered class names; real pixels are the browser walkthrough.
 */

const ALPHA: SiteBootstrap = {
  config: {
    ...DEFAULT_SITE_CONFIG,
    release: { version: '0.1.0-alpha.1', publishedAt: '2026-12-22', assets: [] },
  },
  account: null,
}

const NO_RELEASE: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

function mount(bootstrap: SiteBootstrap) {
  // The stored choice pins the language: jsdom's browser language is en-US.
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', '/')
  return render(<App bootstrap={bootstrap} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('E29 the first screen carries one shot', () => {
  it('shows exactly one hero shot: the 1x workflows file with the two-density srcSet', () => {
    const { container } = mount(ALPHA)
    const shots = screen.getByRole('main').querySelectorAll('img[data-part="hero-shot"]')
    expect(shots).toHaveLength(1)
    const shot = shots[0]
    expect(shot?.getAttribute('src')).toBe('/shots/workflows-light-1x.webp')
    expect(shot?.getAttribute('srcSet')).toBe('/shots/workflows-light-1x.webp 1x, /shots/workflows-light-2x.webp 2x')
    expect(shot?.getAttribute('width')).toBe('1440')
    expect(shot?.getAttribute('height')).toBe('900')
    expect(shot?.getAttribute('fetchpriority')).toBe('high')
    expect(shot?.getAttribute('decoding')).toBe('async')
    expect(container.querySelector('[role="tablist"]')).toBeNull()
  })

  it('captions the shot with the mono signpost and the workflows sentence', () => {
    mount(ALPHA)
    const caption = screen.getByRole('main').querySelector('[data-part="hero-caption"]')
    expect(caption?.textContent).toContain('工作流：重复的事，定义一次')
    expect(caption?.textContent).toContain('在画布上排好每一步')
    const tag = caption?.querySelector('[data-part="scene-tag"]')
    expect(tag?.textContent).toBe('workflows')
    for (const token of ['font-mono', 'text-[color:var(--accent)]']) {
      expect(tag?.className).toContain(token)
    }
  })
})

describe('R41 the measured centred text block', () => {
  it('centres the measured headline', () => {
    const { container } = mount(ALPHA)
    const heading = container.querySelector('h1')
    expect(heading?.textContent).toBe('功能齐全的 AI 工作台，重复的事交给工作流。')
    for (const token of [
      'text-[36px]',
      'md:text-[64px]',
      'font-[650]',
      'leading-[1.05]',
      'tracking-[-0.025em]',
      'max-w-[860px]',
      'text-center',
    ]) {
      expect(heading?.className).toContain(token)
    }
  })

  it('centres the measured subtitle in the muted tone', () => {
    const { container } = mount(ALPHA)
    const subtitle = container.querySelector('h1')?.nextElementSibling
    expect(subtitle?.textContent).toBe(
      '对话、技能、MCP、插件与应用，市面上 AI 工作平台有的功能这里都有。把固定重复的事编成工作流：每一步按画布执行，该停就停，结果每次一致。',
    )
    for (const token of ['max-w-[660px]', 'text-[color:var(--text-2)]', 'text-center']) {
      expect(subtitle?.className).toContain(token)
    }
  })

  it('gives the primary button the honey look and the version suffix', () => {
    mount(ALPHA)
    const cta = screen.getByRole('link', { name: /下载 Infinia/ })
    expect(cta.getAttribute('data-part')).toBe('hero-cta')
    expect(cta.getAttribute('href')).toBe('/download')
    expect(cta.textContent?.startsWith('下载 Infinia')).toBe(true)
    expect(cta.textContent).toContain('v0.1.0-alpha.1')
    for (const token of ['h-[52px]', 'rounded-[14px]', 'bg-[color:var(--accent)]', 'text-[color:var(--text-on-accent)]']) {
      expect(cta.className).toContain(token)
    }
  })

  it('drops the version suffix when no release is configured', () => {
    mount(NO_RELEASE)
    const cta = screen.getByRole('link', { name: '下载 Infinia' })
    expect(cta.textContent).toBe('下载 Infinia')
    // The meta line keeps only what the site knows without a release.
    expect(screen.queryByText('v0.1.0-alpha.1')).toBeNull()
  })

  it('pairs the primary with the centred store button and the meta line', () => {
    mount(ALPHA)
    // The footer carries a link of the same name; the pair lives in main.
    const store = within(screen.getByRole('main')).getByRole('link', { name: '插件商店' })
    expect(store.getAttribute('href')).toBe('/store')
    for (const token of ['h-[52px]', 'rounded-[14px]', 'border']) {
      expect(store.className).toContain(token)
    }
    expect(screen.getByText('macOS · Windows · Linux')).toBeTruthy()
    expect(screen.getByText('AGPL-3.0 开源')).toBeTruthy()
    expect(screen.getByText('v0.1.0-alpha.1')).toBeTruthy()
  })

  it('frames the window shot at 16:10 with the measured radius, border and shadow', () => {
    mount(ALPHA)
    const figure = screen.getByRole('main').querySelector('figure')
    expect(figure?.className).toContain('max-w-[1120px]')
    const shot = figure?.querySelector('img')
    for (const token of ['aspect-[16/10]', 'rounded-[14px]', 'border-[color:var(--border)]', 'shadow-[var(--shadow-md)]']) {
      expect(shot?.className).toContain(token)
    }
    const caption = figure?.querySelector('figcaption')
    expect(caption?.className).toContain('max-w-[760px]')
  })
})
