import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The feature grid (specs/website R42, E30): four plain articles in a fixed
 * order — the real-app shot on top, then the mono signpost, the title, the
 * body and the two bullet points on one line. No card chrome, no button, no
 * hover or opacity states. The source-level "no scroll behaviour" search
 * lives in `shots.test.ts` next to the other file-contract tests.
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

describe('E30 the feature grid', () => {
  it('renders four plain articles in the fixed order, each with one lazy shot', () => {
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
      // 16:10 on a 12px radius with the window's own border.
      for (const token of ['aspect-[16/10]', 'rounded-xl', 'border-[color:var(--border)]']) {
        expect(image?.className).toContain(token)
      }
    }
  })

  it('keeps each article plain: signpost, title, body, two points, no chrome, no button', () => {
    const { container } = mount()
    const features = [...container.querySelectorAll('article[data-part="feature"]')]
    expect(features).toHaveLength(4)
    for (const [index, scene] of FEATURE_ORDER.entries()) {
      const article = features[index]
      expect(article, `feature ${scene}`).toBeTruthy()
      const tag = article?.querySelector('[data-part="scene-tag"]')
      expect(tag?.textContent).toBe(scene)
      for (const token of ['font-mono', 'text-[color:var(--accent)]']) {
        expect(tag?.className).toContain(token)
      }
      for (const point of POINTS[scene]) {
        expect(article?.textContent).toContain(point)
      }
      // Not a card: no border, no background, no shadow, no hover or opacity.
      const className = article?.className ?? ''
      for (const token of ['border', 'shadow', 'bg-[', 'hover:', 'transition', 'opacity']) {
        expect(className).not.toContain(token)
      }
      expect(article?.querySelector('button')).toBeNull()
    }
  })

  it('centres the section title over a two-column grid that folds to one column', () => {
    const { container } = mount()
    const section = container.querySelector('[data-part="features"]')
    const heading = section?.querySelector('h2')
    expect(heading?.textContent).toBe('它能做什么')
    expect(section?.textContent).toContain('对话、邮件、文件传输与插件，都在同一个应用里。')
    for (const token of ['text-center', 'text-[32px]', 'md:text-[40px]', 'font-bold']) {
      expect(heading?.className).toContain(token)
    }
    const grid = container.querySelector('article[data-part="feature"]')?.parentElement
    for (const token of ['grid-cols-1', 'gap-8', 'lg:grid-cols-2']) {
      expect(grid?.className).toContain(token)
    }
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
