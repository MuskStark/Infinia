import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import indexHtmlSource from '../../index.html?raw'
import themeInitSource from '../../public/theme-init.js?raw'
import { App } from '../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../lib/site.js'

/*
 * First-screen tests of the website foundation (S-25 E1, E6, E17, E18 and the
 * v4 header/container card: R53, R55, E38). Layout examples read the rendered
 * class names; the stylesheets' own text is pinned in `structure.test.ts`,
 * which reads the files from disk. The real pixel values — E38's
 * `scrollWidth === clientWidth` at 390/760/1100/1280/1440 and the two paused
 * nodes inside the viewport — cannot be measured in jsdom and stay the
 * browser walkthrough.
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

describe('R53 header and container', () => {
  it('renders the R53 bar: the ink mark brand and no accent anywhere in the chrome', () => {
    mount(FULL)
    const header = screen.getByRole('banner')
    expect(header.className).toContain('site-header')
    const inner = header.firstElementChild
    expect(inner?.className).toContain('site-container')
    expect(inner?.className).toContain('h-16')
    // The brand mark is the inline ink line, not the gradient file (R53).
    expect(header.querySelector('img')).toBeNull()
    expect(header.querySelector('svg path')?.getAttribute('stroke')).toBe('currentColor')
    expect(header.innerHTML).not.toContain('stop-color')
    // The store link leads to the real store route, not an anchor.
    expect(header.querySelector('nav a[href="/store"]')?.getAttribute('href')).toBe('/store')
    // Nav links take the ramp: quiet ink, the current page full ink.
    for (const link of header.querySelectorAll('nav a')) {
      expect(link.className).toContain('text-[14px]')
      expect(link.className).toContain('rounded-lg')
      expect(link.className).not.toContain('--accent')
    }
    const current = header.querySelector('nav a[aria-current="page"]')
    expect(current?.textContent).toBe('首页')
    expect(current?.className).toContain('text-[color:var(--text)]')
    // The header carries a nav link and a button with the same label.
    const download = within(header).getAllByRole('link', { name: '下载' })[1]
    expect(download?.className).toContain('h-[34px]')
    expect(download?.className).toContain('rounded-lg')
    expect(download?.className).toContain('bg-[color:var(--text)]')
    expect(download?.className).toContain('text-[color:var(--bg)]')
    expect(download?.getAttribute('href')).toBe('/download')
    expect(within(header).getByRole('button', { name: '语言' })).toBeTruthy()
    expect(within(header).getByRole('group', { name: '主题' })).toBeTruthy()
    expect(within(screen.getByRole('contentinfo')).getByRole('button', { name: '语言' })).toBeTruthy()
    // No accent in the header chrome at all (R53): ramp and --focus only.
    expect(header.innerHTML).not.toContain('--accent')
  })

  it('orders the right side: menu, theme, language, sign-in, download', () => {
    mount(FULL)
    const header = screen.getByRole('banner')
    const actions = header.firstElementChild?.lastElementChild
    const kids = [...(actions?.children ?? [])]
    // The menu button comes first even though it only shows below 720px.
    expect(kids[0]?.tagName.toLowerCase()).toBe('button')
    expect(kids[0]?.getAttribute('aria-expanded')).toBe('false')
    expect(kids[1]?.getAttribute('role')).toBe('group')
    expect(kids[2]?.querySelector('button')?.getAttribute('aria-haspopup')).toBe('menu')
    expect(kids[3]?.textContent).toBe('登录')
    expect(kids[4]?.textContent).toContain('下载')
  })

  it('marks the active section and hides what the configuration does not provide', () => {
    mount(SIGNED_OUT, '/store/app.infinia.doc-tools')
    const header = screen.getByRole('banner')
    expect(header.querySelector('nav a[aria-current="page"]')?.textContent).toBe('商店')
    expect([...header.querySelectorAll('nav a')].map((link) => link.textContent)).not.toContain('文档')
  })
})

describe('R53/E38 the menu button and the mobile nav panel', () => {
  it('ships the menu button closed and toggles aria-expanded with the panel', () => {
    mount(FULL)
    const header = screen.getByRole('banner')
    const menu = within(header).getByRole('button', { name: '菜单' })
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    expect(header.className).not.toContain('nav-open')
    fireEvent.click(menu)
    expect(menu.getAttribute('aria-expanded')).toBe('true')
    expect(menu.getAttribute('aria-label')).toBe('关闭菜单')
    expect(header.className).toContain('nav-open')
    // The panel is the same nav: the same links, under the 64px bar.
    const nav = header.querySelector('nav')
    expect(nav?.textContent).toContain('首页')
    expect(nav?.textContent).toContain('下载')
    expect(nav?.textContent).toContain('商店')
    expect(nav?.textContent).toContain('登录')
    fireEvent.click(menu)
    expect(menu.getAttribute('aria-expanded')).toBe('false')
    expect(header.className).not.toContain('nav-open')
  })

  it('keeps the 390px row to menu, theme and download: the language control folds into the panel', () => {
    // E38's 390px budget: the widest labels (an English "Download") plus the
    // menu button and the compact theme segments fill the row, so the
    // language pill only shows in the panel below 720px.
    mount(FULL)
    const header = screen.getByRole('banner')
    const languagePill = within(header).getByRole('button', { name: '语言' }).parentElement
    expect(languagePill?.className).toContain('max-[719.98px]:hidden')
    const nav = header.querySelector('nav')
    // The panel carries the same choice as two plain buttons, in a row that
    // itself never shows above the fold.
    const languageRow = nav?.querySelector('div.min-\\[720px\\]\\:hidden')
    expect(languageRow?.className).toContain('min-[720px]:hidden')
    expect(languageRow?.textContent).toContain('中文')
    expect(languageRow?.textContent).toContain('English')
  })

  it('leaves no fixed-offset placeholder from the 72px header behind', () => {
    mount(FULL)
    // The sticky bar participates in layout: nothing offsets against it.
    expect(document.querySelectorAll('.pt-\\[72px\\]')).toHaveLength(0)
  })
})

describe('E6 language switch', () => {
  it('relabels the page, the document language, the title and stores the choice', () => {
    mount(SIGNED_OUT)
    expect(document.title).toBe('Infinia — 功能齐全的 AI 工作台，重复的事交给工作流')
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: '语言' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('The complete AI workbench. Repetitive work goes to flows.')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe('Infinia — The complete AI workbench. Repetitive work goes to flows.')
    expect(localStorage.getItem('infinia.site.lang')).toBe('en')
    expect(within(screen.getByRole('banner')).getAllByRole('link', { name: 'Download' }).length).toBe(2)
  })

  it('restores the stored language on the next visit', () => {
    localStorage.setItem('infinia.site.lang', 'en')
    mount(SIGNED_OUT)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('The complete AI workbench. Repetitive work goes to flows.')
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
    // v4's footer has two groups (product, resources); both are empty here.
    expect(within(footer).queryByRole('heading', { name: '资源' })).toBeNull()
    expect(within(footer).getByRole('heading', { name: '产品' })).toBeTruthy()
  })

  it('renders the configured links', () => {
    mount(FULL)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).getByRole('heading', { name: '资源' })).toBeTruthy()
    expect(footer.querySelector('a[href="https://infinia.app/docs"]')).toBeTruthy()
    expect(footer.querySelector('a[href="https://github.com/example/infinia/issues"]')).toBeTruthy()
    expect(footer.querySelector('a[href="mailto:support@example.com"]')).toBeTruthy()
    // The v4 hero keeps the release version out of the button and shows it
    // in the meta line instead (specs/website R48, E34).
    expect(screen.getByText(/v5\.0\.0/)).toBeTruthy()
  })

  it('takes the v4 shape: the ink mark, two link groups, no accent', () => {
    mount(FULL)
    const footer = screen.getByRole('contentinfo')
    // The brand mark is the inline ink line, not the gradient file (R53).
    expect(footer.querySelector('img')).toBeNull()
    expect(footer.querySelector('svg path')?.getAttribute('stroke')).toBe('currentColor')
    expect(footer.innerHTML).not.toContain('stop-color')
    // Two groups (product, resources); the contact addresses fold into
    // resources so every R5 link survives the merge.
    expect(within(footer).getByRole('heading', { name: '产品' })).toBeTruthy()
    expect(within(footer).getByRole('heading', { name: '资源' })).toBeTruthy()
    expect(within(footer).queryByRole('heading', { name: '联系' })).toBeNull()
    expect(footer.querySelector('a[href="mailto:business@example.com"]')).toBeTruthy()
    // The legal row keeps the two documents and the two controls (R5).
    expect(footer.querySelector('a[href="/legal/terms"]')).toBeTruthy()
    expect(footer.querySelector('a[href="/legal/privacy"]')).toBeTruthy()
    // No accent in the footer (v4): the ramp only.
    expect(footer.innerHTML).not.toContain('--accent')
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
