import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The FAQ section (specs/website R39 as revised for v3, E27, carrying R12's
 * metrics): a centred title over one centred 900px column of six native
 * disclosure cards — no script, keyboard reachable. The first item ships
 * open; each summary is a 72px row whose chevron turns upside down while the
 * item is open.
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

  it('heads the section with a centred title and its note', () => {
    const { container } = mount()
    const section = container.querySelector('[data-part="faq"]')?.closest('section')
    const heading = section?.querySelector('h2')
    for (const token of ['text-[40px]', 'font-bold', 'text-center']) {
      expect(heading?.className).toContain(token)
    }
    expect(heading?.textContent).toBe('常见问题')
    expect(section?.textContent).toContain('六问六答。')
  })
})
