import { render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * Home sections below the first screen (specs/website R9–R13, E4): the
 * feature grid is measured class by class; the open-source band, the "why"
 * cards and the community call are asserted on their data and copy. Layout
 * examples read the rendered class names; real pixels are the main agent's
 * browser walkthrough.
 */

const REPOSITORY = 'https://git.example/infinia'
const DOCS = 'https://docs.example'

const FULL: SiteBootstrap = {
  config: {
    ...DEFAULT_SITE_CONFIG,
    origin: 'https://infinia.example',
    docsUrl: DOCS,
    repositoryUrl: REPOSITORY,
    release: {
      version: '5.0.0',
      publishedAt: '2026-12-12T00:00:00.000Z',
      assets: [
        { platform: 'macos-arm64', url: 'https://dl.example/macos-arm64.dmg' },
        { platform: 'macos-x64', url: 'https://dl.example/macos-x64.dmg' },
        { platform: 'windows-x64', url: 'https://dl.example/windows-x64.exe' },
        { platform: 'windows-arm64', url: 'https://dl.example/windows-arm64.exe' },
        { platform: 'linux-x64', url: 'https://dl.example/linux-x64.AppImage' },
      ],
    },
  },
  account: null,
}

const WITHOUT_LINKS: SiteBootstrap = {
  config: { ...DEFAULT_SITE_CONFIG, docsUrl: null, repositoryUrl: null },
  account: null,
}

function mount(ui: ReactElement, bootstrap: SiteBootstrap, url = '/') {
  // The stored choice pins the language: jsdom's browser language is en-US.
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  return render(<App bootstrap={bootstrap} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('E4 feature cards', () => {
  it('renders the titled section with the measured heading block', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const section = container.querySelector<HTMLElement>('[data-part="features"]')
    expect(section).toBeTruthy()
    const heading = section?.querySelector('h2')
    for (const token of ['text-[48px]', 'font-bold', 'leading-none']) {
      expect(heading?.className).toContain(token)
    }
    expect(heading?.textContent).toBe('一个应用，装下 AI 工作的日常')
    expect(screen.getByText('从对话到自动化，每一项都在本地完成，权限由你把关。')).toBeTruthy()
  })

  it('lays six shadow-less cards into the measured responsive grid', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const section = container.querySelector<HTMLElement>('[data-part="features"]')
    const grid = section?.querySelector('.grid')
    for (const token of ['grid-cols-1', 'gap-6', 'md:grid-cols-2', 'lg:grid-cols-3']) {
      expect(grid?.className).toContain(token)
    }
    const cards = section?.querySelectorAll('[data-part="feature-card"]') ?? []
    expect(cards).toHaveLength(6)
    for (const card of cards) {
      for (const token of ['rounded-2xl', 'border', 'border-[color:var(--border)]', 'p-6']) {
        expect(card.className).toContain(token)
      }
      expect(card.className).not.toMatch(/shadow/)
    }
  })

  it('tints the six icon bases in the spec colour order', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const cards = container.querySelectorAll('[data-part="feature-card"]')
    const colours = ['--info', '--violet', '--danger', '--success', '--accent', '--info']
    expect(cards).toHaveLength(colours.length)
    for (const [index, colour] of colours.entries()) {
      const base = cards[index]?.firstElementChild
      for (const token of ['h-12', 'w-12', 'rounded-2xl']) {
        expect(base?.className).toContain(token)
      }
      expect(base?.className).toContain(`bg-[color:var(${colour}-soft)]`)
      const icon = base?.querySelector('svg')
      expect(icon?.getAttribute('class')).toContain(`text-[color:var(${colour})]`)
    }
  })

  it('writes the card titles and descriptions from the spec copy', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const cards = container.querySelectorAll('[data-part="feature-card"]')
    const first = cards[0]
    const title = first?.querySelector('h3')
    expect(title?.textContent).toBe('多模型对话')
    for (const token of ['text-[18px]', 'font-semibold', 'leading-7']) {
      expect(title?.className).toContain(token)
    }
    expect(first?.querySelector('p')?.textContent).toBe(
      '接入 OpenAI 兼容、Anthropic 与 Gemini 三种接口，自带模型随时切换，密钥只存在本机。',
    )
    const titles = [...cards].map((card) => card.querySelector('h3')?.textContent)
    expect(titles).toEqual([
      '多模型对话',
      '技能与 MCP',
      '权限与沙箱',
      '工作流与定时任务',
      'MCP 应用',
      '插件与商店',
    ])
  })
})

describe('R10 open-source band', () => {
  it('renders the panel with the coloured button, hint and three small cards', () => {
    mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '开源，可以自己部署' })
    const section = heading.closest('section')
    expect(section).toBeTruthy()
    const button = within(section ?? heading).getByRole('link', { name: '查看源代码' })
    expect(button.getAttribute('href')).toBe(REPOSITORY)
    expect(button.getAttribute('rel')).toContain('noopener')
    expect(button.className).toContain('bg-[color:var(--accent-soft)]')
    expect(button.className).toContain('border-[color:var(--accent-line)]')
    expect(button.className).toContain('text-[color:var(--accent)]')
    expect(screen.getByText('不登录也能使用全部本地功能。')).toBeTruthy()
    const cards = section?.querySelectorAll('article') ?? []
    expect(cards).toHaveLength(3)
    expect([...cards].map((card) => card.querySelector('h3')?.textContent)).toEqual([
      '本地优先',
      '权限透明',
      '可扩展',
    ])
  })

  it('hides the repository button and hint when no repository is configured', () => {
    mount(<App bootstrap={WITHOUT_LINKS} />, WITHOUT_LINKS)
    expect(screen.queryByRole('link', { name: '查看源代码' })).toBeNull()
    expect(screen.queryByText('不登录也能使用全部本地功能。')).toBeNull()
    // The three small cards stay.
    expect(screen.getByText('本地优先')).toBeTruthy()
  })
})

describe('R11 why cards', () => {
  it('renders six two-column cards whose key phrase carries the strong underline', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '为什么选 Infinia' })
    const section = heading.closest('section')
    const grid = section?.querySelector('.grid')
    for (const token of ['grid-cols-1', 'gap-4', 'md:grid-cols-2']) {
      expect(grid?.className).toContain(token)
    }
    const cards = section?.querySelectorAll('article') ?? []
    expect(cards).toHaveLength(6)
    const first = cards[0]
    expect(first?.querySelector('h3')?.textContent).toBe('项目驱动')
    const paragraph = first?.querySelector('p')
    expect(paragraph?.textContent).toBe('每个项目绑定一个工作目录，会话按项目归档。')
    const phrase = paragraph?.querySelector('span')
    for (const token of ['border-b', 'border-[color:var(--border-strong)]']) {
      expect(phrase?.className).toContain(token)
    }
    expect(phrase?.textContent).toBe('绑定一个工作目录')
    expect([...cards].map((card) => card.querySelector('h3')?.textContent)).toEqual([
      '项目驱动',
      '操作流水',
      '记忆与子代理',
      '三档沙箱',
      '工作流模板',
      '内置 Excel 拆分',
    ])
  })
})

describe('R13 community call', () => {
  it('renders both buttons to the configured addresses', () => {
    mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '参与 Infinia' })
    const section = heading.closest('section')
    expect(section?.className).toContain('bg-[color:var(--bg-subtle)]')
    const issues = within(section ?? heading).getByRole('link', { name: '反馈问题' })
    expect(issues.getAttribute('href')).toBe(`${REPOSITORY}/issues`)
    const docs = within(section ?? heading).getByRole('link', { name: '查阅文档' })
    expect(docs.getAttribute('href')).toBe(DOCS)
  })

  it('renders no community section when neither repository nor docs is configured', () => {
    mount(<App bootstrap={WITHOUT_LINKS} />, WITHOUT_LINKS)
    expect(screen.queryByRole('heading', { name: '参与 Infinia' })).toBeNull()
    expect(screen.queryByText('反馈问题、查阅文档，或在自己的服务器上运行它。')).toBeNull()
  })
})
