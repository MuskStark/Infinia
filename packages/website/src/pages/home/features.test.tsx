import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The feature rows (specs/website「首页 v4」R50, E35): one ruled row per
 * scene in fixed order — the scene's copy column (4/12) beside its real-app
 * shot (8/12), no signpost, no card chrome, no button. The section title is
 * the shared left-aligned block of R52. The source-level "no scroll
 * behaviour" search lives in `shots.test.ts`; the stylesheet measures of the
 * rows live there too.
 */

const SIGNED_OUT: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }
const FEATURE_ORDER = ['chat', 'mail', 'transfer', 'store'] as const
type FeatureScene = (typeof FEATURE_ORDER)[number]

const POINTS: Record<FeatureScene, [string, string]> = {
  chat: ['每一步工具调用先给你看', '会话按项目归档，接着上次继续'],
  mail: ['账号配置留在本机', '批量发送逐个报告送达状态'],
  transfer: ['不依赖网络', '接收窗口被遮挡时会提醒你'],
  store: ['经签名的商店分发', '也可以从本地 .ipk 安装'],
}

const NUMBERS = ['01', '02', '03', '04'] as const

function mount(theme: 'light' | 'dark' = 'light') {
  // The stored choice pins both preferences: jsdom's browser language is en-US.
  localStorage.setItem('infinia.site.lang', 'zh')
  localStorage.setItem('infinia.site.theme', theme)
  window.history.replaceState(null, '', '/')
  return render(<App bootstrap={SIGNED_OUT} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('E35 one row per scene', () => {
  it('renders four plain article rows in the fixed order, each with one lazy shot', () => {
    const { container } = mount()
    const features = container.querySelectorAll('[data-part="features"] article[data-part="feature"]')
    expect(features).toHaveLength(4)
    for (const [index, scene] of FEATURE_ORDER.entries()) {
      const article = features[index]
      expect(article, `feature ${scene}`).toBeTruthy()
      expect(article?.getAttribute('data-scene')).toBe(scene)
      const images = article?.querySelectorAll('img') ?? []
      expect(images).toHaveLength(1)
      const image = images[0]
      expect(image?.getAttribute('src')).toBe(`/shots/${scene}-light-1x.webp`)
      expect(image?.getAttribute('srcSet')).toBe(`/shots/${scene}-light-1x.webp 1x, /shots/${scene}-light-2x.webp 2x`)
      expect(image?.getAttribute('loading')).toBe('lazy')
      expect(image?.getAttribute('decoding')).toBe('async')
      expect(image?.getAttribute('width')).toBe('1440')
      expect(image?.getAttribute('height')).toBe('900')
      // 16:10 on a 12px radius with the window's own border (R50, as R33).
      for (const token of ['aspect-[16/10]', 'rounded-xl', 'border-[color:var(--border)]']) {
        expect(image?.className).toContain(token)
      }
    }
  })

  it('carries no signpost anywhere in the section (E35)', () => {
    const { container } = mount()
    expect(container.querySelector('[data-part="features"]')?.querySelectorAll('[data-part="scene-tag"]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-part="scene-tag"]')).toHaveLength(0)
  })

  it('keeps each row plain: number, title, body, two ruled points, no chrome, no button', () => {
    const { container } = mount()
    const features = [...container.querySelectorAll('article[data-part="feature"]')]
    expect(features).toHaveLength(4)
    for (const [index, scene] of FEATURE_ORDER.entries()) {
      const article = features[index]
      expect(article, `feature ${scene}`).toBeTruthy()
      // The mono number of the row: 01 through 04.
      const number = article?.querySelector('p')
      expect(number?.textContent).toBe(NUMBERS[index])
      expect(number?.className).toContain('font-mono')
      expect(number?.className).toContain('text-[13px]')
      // Title 20px, body 15px in the muted tone (R50).
      const heading = article?.querySelector('h3')
      expect(heading?.textContent).toBe(
        { chat: '多模型对话', mail: '邮件', transfer: '离线传输', store: '插件与商店' }[scene],
      )
      expect(heading?.className).toContain('text-[20px]')
      const body = heading?.nextElementSibling
      expect(body?.className).toContain('text-[15px]')
      expect(body?.className).toContain('text-[color:var(--text-2)]')
      // Two points, each on its own line, under a hairline rule (R50).
      const points = body?.nextElementSibling
      expect(points?.className).toContain('border-t')
      expect(points?.className).toContain('pt-4')
      const lines = points?.querySelectorAll('p') ?? []
      expect(lines).toHaveLength(2)
      expect(lines[0]?.textContent).toBe(POINTS[scene][0])
      expect(lines[1]?.textContent).toBe(POINTS[scene][1])
      // 13px at 1.7 in the third tone (R50); the type sits on the ruled block.
      expect(points?.className).toContain('text-[13px]')
      expect(points?.className).toContain('leading-[1.7]')
      expect(points?.className).toContain('text-[color:var(--text-3)]')
      // Not a card: no border of its own, no background, no shadow, no hover.
      const className = article?.className ?? ''
      for (const token of ['shadow', 'bg-[', 'hover:', 'rounded']) {
        expect(className).not.toContain(token)
      }
      expect(article?.querySelector('button')).toBeNull()
    }
  })

  it('rules the rows apart with 48px of air and splits them 4/12 and 8/12 (R50)', () => {
    const { container } = mount()
    const features = [...container.querySelectorAll('article[data-part="feature"]')]
    for (const article of features) {
      // 48px vertical padding, hairline on top of every row, 48px column gap.
      for (const token of ['py-12', 'border-t', 'border-[color:var(--border)]', 'lg:gap-12']) {
        expect(article.className).toContain(token)
      }
      // Two columns of the 12-column grid; one column below 1024px.
      for (const token of ['grid', 'grid-cols-1', 'lg:grid-cols-12']) {
        expect(article.className).toContain(token)
      }
      const columns = article.children
      expect(columns).toHaveLength(2)
      expect(columns[0]?.className).toContain('lg:col-span-4')
      expect(columns[1]?.className).toContain('lg:col-span-8')
    }
  })

  it('anchors the hero store button: the store row carries id="store"', () => {
    const { container } = mount()
    expect(container.querySelector('article[data-scene="store"]')?.getAttribute('id')).toBe('store')
  })

  it('takes the dark shots while the theme is dark', () => {
    const { container } = mount('dark')
    const images = [...container.querySelectorAll('article[data-part="feature"] img')]
    expect(images).toHaveLength(4)
    for (const image of images) {
      expect(image.getAttribute('src')).toContain('-dark-')
    }
  })
})

describe('R52 the section title of the feature rows', () => {
  it('left-aligns the shared title block over the rows', () => {
    const { container } = mount()
    const section = container.querySelector('[data-part="features"]')
    const heading = section?.querySelector('h2')
    expect(heading?.textContent).toBe('它能做什么')
    expect(section?.textContent).toContain('对话、邮件、文件传输与插件，都在同一个应用里。')
    // Left-aligned at 28px (R52): no centre, the shared block of R52.
    expect(heading?.className).not.toContain('text-center')
    expect(heading?.className).toContain('text-[28px]')
    expect(heading?.closest('.mx-auto')).toBeNull()
  })
})
