import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The legal pages (specs/website R30): each is a 768px column with a draft
 * notice on top, a 40px title and at least six headed paragraphs.
 */

const BOOTSTRAP: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

function mount(url: '/legal/terms' | '/legal/privacy') {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  return render(<App bootstrap={BOOTSTRAP} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('R30 legal pages', () => {
  it('renders the terms draft with the notice, title and six paragraphs', () => {
    mount('/legal/terms')
    expect(document.title).toBe('服务条款 · Infinia')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('服务条款')
    expect(screen.getByText('本文档为草稿，正式发布前须经法律审阅。')).toBeTruthy()
    const paragraphs = document.querySelectorAll('main section p')
    expect(paragraphs.length).toBeGreaterThanOrEqual(6)
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.className).toContain('text-[40px]')
    expect(heading.className).toContain('font-bold')
    expect(screen.getByText('服务范围')).toBeTruthy()
  })

  it('renders the privacy draft with the notice, title and six paragraphs', () => {
    mount('/legal/privacy')
    expect(document.title).toBe('隐私政策 · Infinia')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('隐私政策')
    expect(screen.getByText('本文档为草稿，正式发布前须经法律审阅。')).toBeTruthy()
    const paragraphs = document.querySelectorAll('main section p')
    expect(paragraphs.length).toBeGreaterThanOrEqual(6)
    expect(screen.getByText('我们收集的信息')).toBeTruthy()
  })
})
