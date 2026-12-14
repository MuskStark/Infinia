import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import indexHtmlSource from '../../index.html?raw'
import themeInitSource from '../../public/theme-init.js?raw'
import { App } from '../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../lib/site.js'

/*
 * First-screen tests of the website foundation (S-25 E1–E3, E6, E17, E18).
 * Layout examples read the rendered class names; the real pixel values are
 * the main agent's browser walkthrough.
 */

const SIGNED_OUT: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }
const FULL: SiteBootstrap = {
  config: {
    name: 'Infinia',
    origin: 'https://infinia.app',
    docsUrl: 'https://infinia.app/docs',
    repositoryUrl: 'https://github.com/example/infinia',
    supportEmail: 'support@example.com',
    businessEmail: 'business@example.com',
    mailConfigured: true,
    release: { version: '5.0.0', publishedAt: '2026-12-12', assets: [] },
  },
  account: null,
}

function mount(bootstrap: SiteBootstrap, url = '/') {
  // The stored choice pins the language: jsdom's browser language is en-US.
  if (localStorage.getItem('infinia.site.lang') === null) localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  return render(<App bootstrap={bootstrap} />)
}

afterEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove('dark')
  document.documentElement.removeAttribute('data-theme')
})

describe('E1 theme bootstrap', () => {
  it('applies the stored dark theme before the first render', () => {
    localStorage.setItem('infinia.site.theme', 'dark')
    mount(SIGNED_OUT)
    expect(document.documentElement.className).toContain('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('ships as the first script of the head, external, with no inline script', () => {
    expect(themeInitSource).toContain("document.documentElement.classList.toggle('dark'")
    const html = indexHtmlSource
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'))
    const scripts = [...head.matchAll(/<script\b[^>]*>/g)].map((match) => match[0])
    expect(scripts[0]).toBe('<script src="/theme-init.js">')
    expect(head).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>\s*\S/)
    expect(html).not.toMatch(/\son[a-z]+=/)
  })
})

describe('E2 header', () => {
  it('is a fixed 72px bar with the measured inner row and link metrics', () => {
    mount(FULL)
    const header = screen.getByRole('banner')
    expect(header.className).toContain('fixed')
    expect(header.className).toContain('h-[72px]')
    expect(header.className).toContain('backdrop-blur-[12px]')
    const inner = header.firstElementChild
    expect(inner?.className).toContain('max-w-[1552px]')
    expect(inner?.className).toContain('px-4')
    for (const link of header.querySelectorAll('nav a')) {
      expect(link.className).toContain('h-9')
      expect(link.className).toContain('text-[15px]')
      expect(link.className).toContain('font-medium')
    }
    const current = header.querySelector('nav a[aria-current="page"]')
    expect(current?.textContent).toBe('首页')
    expect(current?.className).toContain('text-[color:var(--accent)]')
    // The header carries a nav link and a button with the same label.
    const download = within(header).getAllByRole('link', { name: '下载' })[1]
    expect(download?.className).toContain('h-9')
    expect(download?.className).toContain('rounded-xl')
    expect(download?.getAttribute('href')).toBe('/download')
    expect(within(header).getByRole('button', { name: '语言' })).toBeTruthy()
    expect(within(header).getByRole('group', { name: '主题' })).toBeTruthy()
    expect(within(screen.getByRole('contentinfo')).getByRole('button', { name: '语言' })).toBeTruthy()
  })

  it('marks the active section and hides what the configuration does not provide', () => {
    mount(SIGNED_OUT, '/store/app.infinia.doc-tools')
    const header = screen.getByRole('banner')
    expect(header.querySelector('nav a[aria-current="page"]')?.textContent).toBe('商店')
    expect([...header.querySelectorAll('nav a')].map((link) => link.textContent)).not.toContain('文档')
  })
})

describe('E3 first screen', () => {
  it('renders the headline, three underlined keywords and the neutral button', () => {
    mount(FULL)
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('本地优先的 AI 工作台')
    for (const token of ['text-[60px]', 'font-semibold', 'leading-none', 'tracking-[-0.025em]']) {
      expect(heading.className).toContain(token)
    }
    const subtitle = heading.nextElementSibling
    expect(subtitle?.className).toContain('text-[18px]')
    expect(subtitle?.className).toContain('leading-7')
    expect(subtitle?.className).toContain('text-[color:var(--text-2)]')
    const keys = subtitle?.querySelectorAll('[data-part="hero-key"]')
    expect(keys).toHaveLength(3)
    for (const key of keys ?? []) {
      expect(key.className).toContain('border-b-2')
      expect(key.className).toContain('border-[color:var(--accent)]')
    }
    const cta = screen.getByRole('link', { name: /下载 Infinia/ })
    expect(cta.getAttribute('data-part')).toBe('hero-cta')
    for (const token of ['h-12', 'rounded-2xl', 'px-8', 'bg-[color:var(--text)]', 'text-[color:var(--bg)]']) {
      expect(cta.className).toContain(token)
    }
    expect(cta.getAttribute('href')).toBe('/download')
  })

  it('shows the light chat shot and switches it from the tab bar', () => {
    mount(SIGNED_OUT)
    const shot = screen.getByRole('img', { name: '对话' })
    expect(shot.getAttribute('src')).toBe('/shots/chat-light.jpg')
    fireEvent.click(screen.getByRole('tab', { name: '工作流' }))
    expect(screen.getByRole('img', { name: '工作流' }).getAttribute('src')).toBe('/shots/workflows-light.jpg')
    expect(screen.getByRole('tab', { name: '工作流' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tab', { name: '对话' }).getAttribute('aria-selected')).toBe('false')
  })

  it('takes the dark shots while the theme is dark', () => {
    localStorage.setItem('infinia.site.theme', 'dark')
    mount(SIGNED_OUT)
    fireEvent.click(screen.getByRole('tab', { name: '工作流' }))
    expect(screen.getByRole('img', { name: '工作流' }).getAttribute('src')).toBe('/shots/workflows-dark.jpg')
  })

  it('keeps an empty frame when a shot fails to load, and loads the next scene on its own', () => {
    mount(SIGNED_OUT)
    const frame = screen.getByRole('img', { name: '对话' }).parentElement
    fireEvent.error(screen.getByRole('img', { name: '对话' }))
    // No broken-image glyph or alt text: the frame stays, the image is gone.
    expect(frame?.querySelector('img')).toBeNull()
    expect(frame?.className).toContain('aspect-[16/10]')
    // The outgoing shot overlays the frame, so the frame is the positioned ancestor.
    expect(frame?.className).toContain('relative')
    fireEvent.click(screen.getByRole('tab', { name: '工作流' }))
    expect(screen.getByRole('img', { name: '工作流' }).getAttribute('src')).toBe('/shots/workflows-light.jpg')
  })

  it('switches the theme from the segmented control and persists it', () => {
    mount(SIGNED_OUT)
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: '浅色' }))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('infinia.site.theme')).toBe('light')
    expect(screen.getByRole('img', { name: '对话' }).getAttribute('src')).toBe('/shots/chat-light.jpg')
  })
})

describe('E6 language switch', () => {
  it('relabels the page, the document language, the title and stores the choice', () => {
    mount(SIGNED_OUT)
    expect(document.title).toBe('Infinia — 本地优先的 AI 工作台')
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: '语言' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('The local-first AI workbench')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe('Infinia — The local-first AI workbench')
    expect(localStorage.getItem('infinia.site.lang')).toBe('en')
    expect(within(screen.getByRole('banner')).getAllByRole('link', { name: 'Download' }).length).toBe(2)
  })

  it('restores the stored language on the next visit', () => {
    localStorage.setItem('infinia.site.lang', 'en')
    mount(SIGNED_OUT)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('The local-first AI workbench')
  })
})

describe('E17 site configuration', () => {
  it('hides the links it does not know when the configuration could not be read', () => {
    mount(SIGNED_OUT)
    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).not.toContain('文档')
    expect(footer.textContent).not.toContain('源代码')
    expect(footer.textContent).not.toContain('支持邮箱')
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy()
  })

  it('leaves no empty group behind when a deployment configures no address', () => {
    mount(SIGNED_OUT)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).queryByRole('heading', { name: '资源' })).toBeNull()
    expect(within(footer).queryByRole('heading', { name: '联系' })).toBeNull()
    // The groups that need no configuration stay.
    expect(within(footer).getByRole('heading', { name: '产品' })).toBeTruthy()
  })

  it('renders the configured links', () => {
    mount(FULL)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('heading', { name: '资源' })).toBeTruthy()
    expect(within(footer).getByRole('heading', { name: '联系' })).toBeTruthy()
    expect(footer.querySelector('a[href="https://infinia.app/docs"]')).toBeTruthy()
    expect(footer.querySelector('a[href="https://github.com/example/infinia/issues"]')).toBeTruthy()
    expect(footer.querySelector('a[href="mailto:support@example.com"]')).toBeTruthy()
    expect(screen.getByRole('link', { name: /v5\.0\.0/ })).toBeTruthy()
  })
})

describe('E18 404', () => {
  it('titles the page and offers the way home', () => {
    mount(SIGNED_OUT, '/nope')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('页面不存在')
    expect(document.title).toBe('页面不存在 · Infinia')
    const home = screen.getByRole('button', { name: '回首页' })
    expect(home.getAttribute('href')).toBe('/')
  })
})
