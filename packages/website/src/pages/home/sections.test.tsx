import { render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The home sections under the first screen (specs/website R43, E31, R38,
 * R13, and R44's E32): the two claim bands are centred headings over three
 * equal hairline columns; the open-source band keeps its buttons and mono
 * list; the community call keeps its v1 assertions; nothing in `main` is
 * sticky. Layout examples read the rendered class names; real pixels are the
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

describe('E31 claim bands', () => {
  it('renders exactly two claims of three equal hairline columns', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const claims = container.querySelectorAll('[data-part="claims"] [data-part="claim"]')
    expect(claims).toHaveLength(2)
    for (const claim of claims) {
      const items = claim.querySelectorAll('[data-part="claim-item"]')
      expect(items).toHaveLength(3)
      // The row laying the three columns out is a 3-column grid on wide screens.
      const row = items[0]?.parentElement
      expect(row?.className).toContain('lg:grid-cols-3')
      for (const item of items) {
        // No icons and no colour blocks: type carries the column.
        expect(item.querySelector('svg')).toBeNull()
        // Every column opens with its own top hairline and 20px of air.
        expect(item.className).toContain('border-t')
        expect(item.className).toContain('pt-5')
      }
    }
  })

  it('centres every band heading and its note', () => {
    const { container } = mount(<App bootstrap={FULL} />, FULL)
    const claims = container.querySelectorAll('[data-part="claim"]')
    for (const claim of claims) {
      const heading = claim.querySelector('h2')
      for (const token of ['text-center', 'text-[32px]', 'font-[650]']) {
        expect(heading?.className).toContain(token)
      }
      const note = heading?.nextElementSibling
      expect(note?.className).toContain('text-center')
    }
  })

  it('writes the two bands from the spec copy', () => {
    mount(<App bootstrap={FULL} />, FULL)
    expect(screen.getByRole('heading', { level: 2, name: 'AI 工作平台该有的，都有' })).toBeTruthy()
    expect(screen.getByText('不是单点工具：对话、扩展与自动化在同一处。')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: '固定重复的事，交给工作流' })).toBeTruthy()
    expect(screen.getByText('流程画在画布上，每一步都确定。')).toBeTruthy()
    for (const name of ['自带模型', '技能与 MCP', '插件与应用', '按画布执行', '条件分支', '等你批准']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeTruthy()
    }
    expect(screen.getByText('接入 OpenAI 兼容、Anthropic 与 Gemini 三种接口，自带模型随时切换。')).toBeTruthy()
    expect(screen.getByText('工具结果里直接打开交互式应用，比如内置的 Excel 拆分与离线传输。')).toBeTruthy()
    expect(screen.getByText('每一步做什么、按什么顺序，画布上一目了然；读、写与运行都有记录。')).toBeTruthy()
    expect(screen.getByText('用技能教它做事，用 MCP 服务器接上外部工具。')).toBeTruthy()
    expect(screen.getByText('走哪条路由条件决定，同样的输入走同样的路。')).toBeTruthy()
    expect(screen.getByText('需要人确认的步骤会停下来，批准后才继续。')).toBeTruthy()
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
    expect(lines[0]?.textContent).toContain('会话、设置与项目存在本机')
    expect(lines[1]?.textContent).toContain('每一步读写与运行都有记录')
    expect(lines[2]?.textContent).toContain('官网、账号与商店服务同样开源')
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

  it('renders no community section when neither repository nor docs is configured', () => {
    mount(<App bootstrap={WITHOUT_LINKS} />, WITHOUT_LINKS)
    expect(screen.queryByRole('heading', { name: '参与 Infinia' })).toBeNull()
    expect(screen.queryByText('反馈问题、查阅文档，或在自己的服务器上运行它。')).toBeNull()
  })
})
