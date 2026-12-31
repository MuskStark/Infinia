import { render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The home sections under the first screen (specs/website「首页 v4」R51's
 * claims half, E36, R38, R13, R52 and R44's E32): the claims band is one
 * left-aligned heading over a three-row index table — the second claim band
 * became the flows band (`flows.test.tsx`); the open-source band rules its
 * three mono lines as a numbered list (01–03, the reference's .os-lines);
 * the community call keeps its links, titled by the shared R52 block;
 * nothing in `main` is sticky. Layout examples read the rendered class
 * names; real pixels are the browser walkthrough.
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

describe('E36 the claims index table', () => {
  it('is one heading over exactly three ruled rows (no second claim band)', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const claims = container.querySelector('[data-part="claims"]')
    expect(claims).toBeTruthy()
    // The v4 band is a single index: one h2, three rows, no second claim.
    expect(claims?.querySelectorAll('h2')).toHaveLength(1)
    expect(claims?.querySelectorAll('[data-part="claim"]')).toHaveLength(0)
    const items = claims?.querySelectorAll('[data-part="claim-item"]') ?? []
    expect(items).toHaveLength(3)
    for (const [index, item] of [...items].entries()) {
      // No icons and no colour blocks: type carries the row.
      expect(item.querySelector('svg')).toBeNull()
      // Every row opens with a strong hairline; the last also closes with one.
      expect(item.className).toContain('border-t')
      expect(item.className).toContain('border-[color:var(--border-strong)]')
      if (index === items.length - 1) {
        expect(item.className).toContain('border-b-[color:var(--border-strong)]')
      } else {
        expect(item.className).not.toContain('border-b')
      }
      // 24px of air above and below the row's content (R51).
      expect(item.className).toContain('py-6')
    }
  })

  it('lays every row out as number, name (5/12) and body (7/12), folding below 820px', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const items = container.querySelectorAll('[data-part="claims"] [data-part="claim-item"]')
    for (const item of items) {
      // 48px number column, 5/12 name, 7/12 body; two columns below 820px with
      // the body wrapping to the second column (R51).
      for (const token of [
        'grid-cols-[48px_minmax(0,5fr)_minmax(0,7fr)]',
        'max-[819px]:grid-cols-[32px_1fr]',
      ]) {
        expect(item.className).toContain(token)
      }
      const [number, name, body] = item.children
      expect(number?.className).toContain('font-mono')
      expect(number?.className).toContain('text-[13px]')
      expect(name?.tagName.toLowerCase()).toBe('h3')
      expect(name?.className).toContain('text-[20px]')
      expect(body?.className).toContain('text-[15px]')
      expect(body?.className).toContain('max-[819px]:col-start-2')
    }
  })

  it('left-aligns the single heading and its note (R52)', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const heading = container.querySelector('[data-part="claims"] h2')
    expect(heading?.textContent).toBe('AI 工作平台该有的，都有')
    for (const token of ['text-center', 'text-[32px]', 'font-[650]']) {
      expect(heading?.className).not.toContain(token)
    }
    expect(heading?.className).toContain('text-[28px]')
    const note = heading?.nextElementSibling
    expect(note?.className).not.toContain('text-center')
    expect(note?.className).toContain('text-[15px]')
  })

  it('writes the index from the spec copy', () => {
    mount(<App bootstrap={FULL} />, FULL)
    expect(screen.getByRole('heading', { level: 2, name: 'AI 工作平台该有的，都有' })).toBeTruthy()
    expect(screen.getByText('不是单点工具：对话、扩展与自动化在同一处。')).toBeTruthy()
    for (const name of ['自带模型', '技能与 MCP', '插件与应用']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeTruthy()
    }
    expect(screen.getByText('接入 OpenAI 兼容、Anthropic 与 Gemini 三种接口，自带模型随时切换。')).toBeTruthy()
    expect(screen.getByText('用技能教它做事，用 MCP 服务器接上外部工具。')).toBeTruthy()
    expect(screen.getByText('工具结果里直接打开交互式应用，比如内置的 Excel 拆分与离线传输。')).toBeTruthy()
  })
})

describe('E32 nothing sticks', () => {
  it('leaves no sticky element inside main on the home page', () => {
    mount(<App bootstrap={FULL} />, FULL)
    expect(screen.getByRole('main').querySelectorAll('[class*="sticky"]')).toHaveLength(0)
  })
})

describe('R38 open-source band', () => {
  it('pairs the licence copy with the neutral button, the bordered one and the mono list', () => {
    mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '开源，可以自己部署' })
    const section = heading.closest('section')
    expect(section?.className).toContain('bg-[color:var(--bg-subtle)]')
    expect(screen.getByText('Infinia 以 AGPL-3.0 发布。不登录也能使用全部功能。')).toBeTruthy()
    const source = within(section ?? heading).getByRole('link', { name: '查看源代码' })
    expect(source.getAttribute('href')).toBe(REPOSITORY)
    expect(source.getAttribute('rel')).toContain('noopener')
    expect(source.className).toContain('bg-[color:var(--text)]')
    expect(source.className).toContain('text-[color:var(--bg)]')
    const deploy = within(section ?? heading).getByRole('link', { name: '自己部署' })
    expect(deploy.getAttribute('href')).toBe(DOCS)
    expect(deploy.className).toContain('border-[color:var(--border)]')
    const list = section?.querySelector('ul')
    expect(list?.className).toContain('font-mono')
    const lines = list?.querySelectorAll('li') ?? []
    expect(lines).toHaveLength(3)
    expect(lines[0]?.textContent).toContain('01')
    expect(lines[0]?.textContent).toContain('会话、设置与项目存在本机')
    expect(lines[1]?.textContent).toContain('02')
    expect(lines[1]?.textContent).toContain('每一步读写与运行都有记录')
    expect(lines[2]?.textContent).toContain('03')
    expect(lines[2]?.textContent).toContain('官网、账号与商店服务同样开源')
  })

  it('rules the mono lines as the numbered list of the reference (.os-lines)', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const lines = container.querySelectorAll('section ul li')
    expect(lines.length).toBeGreaterThanOrEqual(3)
    for (const [index, line] of [...lines].entries()) {
      // Every row opens with a strong hairline; the last also closes with one.
      expect(line.className).toContain('border-t')
      expect(line.className).toContain('border-[color:var(--border-strong)]')
      expect(line.className).toContain('py-3')
      // A 32px number column before the line itself (reference .os-lines).
      expect(line.className).toContain('grid-cols-[32px_minmax(0,1fr)]')
      const number = line.firstElementChild
      expect(number?.className).toContain('font-mono')
      expect(number?.className).toContain('text-[13px]')
      expect(number?.textContent).toBe(['01', '02', '03'][index])
    }
    expect(lines[lines.length - 1]?.className).toContain('border-b')
  })

  it('titles the band with the shared left-aligned R52 block', () => {
    mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '开源，可以自己部署' })
    expect(heading.className).toContain('text-[28px]')
    expect(heading.className).not.toContain('text-center')
  })

  it('hides the button row when no address is configured, keeping the list', () => {
    mount(<App bootstrap={WITHOUT_LINKS} />, WITHOUT_LINKS)
    expect(screen.queryByRole('link', { name: '查看源代码' })).toBeNull()
    expect(screen.queryByRole('link', { name: '自己部署' })).toBeNull()
    expect(screen.getByText(/会话、设置与项目存在本机/)).toBeTruthy()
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

  it('titles the call with the shared left-aligned R52 block', () => {
    mount(<App bootstrap={FULL} />, FULL)
    const heading = screen.getByRole('heading', { level: 2, name: '参与 Infinia' })
    expect(heading.className).toContain('text-[28px]')
    expect(heading.className).not.toContain('text-center')
    // The buttons follow the title block on the container's left edge.
    expect(heading.closest('section')?.querySelector('.site-container')?.className).not.toContain('text-center')
  })

  it('renders no community section when neither repository nor docs is configured', () => {
    mount(<App bootstrap={WITHOUT_LINKS} />, WITHOUT_LINKS)
    expect(screen.queryByRole('heading', { name: '参与 Infinia' })).toBeNull()
    expect(screen.queryByText('反馈问题、查阅文档，或在自己的服务器上运行它。')).toBeNull()
  })
})
