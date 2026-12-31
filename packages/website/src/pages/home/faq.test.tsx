import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The FAQ section (specs/website R39's list as kept by「首页 v4」, carrying
 * R12's metrics, titled per R52): the shared left-aligned title block above
 * the single 900px column of six native disclosure cards — no script,
 * keyboard reachable. The first item ships open; each summary is a 72px row
 * whose chevron turns upside down while the item is open, and the open row's
 * summary carries the walked-path inset line on its left edge (the v4
 * signature, R51's honey used only on the run path).
 */

const BOOTSTRAP: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

function mount(url = '/') {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  return render(<App bootstrap={BOOTSTRAP} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('E5/E27 common questions', () => {
  it('lays one centred column with six items, only the first open', () => {
    const { container } = mount()
    const faq = container.querySelector<HTMLElement>('[data-part="faq"]')
    expect(faq).toBeTruthy()
    expect(faq?.className).toContain('max-w-[900px]')
    expect(faq?.className).toContain('mx-auto')
    const items = faq?.querySelectorAll('details') ?? []
    expect(items).toHaveLength(6)
    expect(items[0]?.hasAttribute('open')).toBe(true)
    for (const item of [...items].slice(1)) {
      expect(item.hasAttribute('open')).toBe(false)
    }
  })

  it('measures every summary row and rotates its chevron while open', () => {
    const { container } = mount()
    const items = container.querySelectorAll('[data-part="faq"] details')
    for (const item of items) {
      const summary = item.querySelector('summary')
      for (const token of ['h-[72px]', 'p-6', 'text-base', 'list-none']) {
        expect(summary?.className).toContain(token)
      }
      const chevron = summary?.querySelector('svg')
      for (const token of ['group-open:rotate-180', 'transition-transform', 'duration-200']) {
        expect(chevron?.getAttribute('class')).toContain(token)
      }
    }
  })

  it('marks the open row with the walked-path line on its summary', () => {
    const { container } = mount()
    const items = container.querySelectorAll('[data-part="faq"] details')
    // jsdom computes no styles: the line is pinned as the open state's class —
    // a `group-open:` variant, so it paints only while the item is open — and
    // the first item (shipped open) is the one row that carries it visually.
    for (const item of [...items]) {
      const summary = item.querySelector('summary')
      expect(summary?.className).toContain('group-open:shadow-[inset_2px_0_0_var(--path)]')
    }
    // The honey stays on the run path: no other accent or path colour in the column.
    for (const item of [...items]) {
      expect(item.className).not.toContain('--accent')
      expect(item.querySelector('summary')?.className).not.toContain('text-[color:var(--path)]')
    }
  })

  it('writes the six questions and answers from the spec copy', () => {
    const { container } = mount()
    const items = container.querySelectorAll('[data-part="faq"] details')
    const questions = [...items].map((item) => item.querySelector('summary')?.textContent)
    expect(questions).toEqual([
      '什么是 Infinia？',
      'Infinia 免费吗？',
      '我的数据存在哪里？',
      '支持哪些模型接口？',
      '必须登录吗？',
      '怎么安装插件？',
    ])
    expect(items[0]?.querySelector('p')?.textContent).toBe(
      'Infinia 是一个功能齐全的 AI 工作台：多模型对话、技能、MCP、插件与应用，再把固定重复的事编成工作流自动执行。',
    )
    expect(items[5]?.querySelector('p')?.textContent).toBe(
      '打开应用左侧的「插件」，选一个插件，看清它需要的权限后确认安装；也可以从本地的 .ipk 文件安装。',
    )
  })

  it('heads the section with the shared left-aligned title (R52)', () => {
    const { container } = mount()
    const section = container.querySelector('[data-part="faq"]')?.closest('section')
    const heading = section?.querySelector('h2')
    expect(heading?.textContent).toBe('常见问题')
    expect(section?.textContent).toContain('六问六答。')
    // R52 replaces the centred block: 28px, left-aligned, inside the column.
    expect(heading?.className).not.toContain('text-center')
    expect(heading?.className).not.toContain('text-[40px]')
    expect(heading?.className).toContain('text-[28px]')
    expect(heading?.closest('[data-part="faq"]')).not.toBeNull()
  })
})
