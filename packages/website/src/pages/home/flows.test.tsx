import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { App } from '../../App.js'
import { MESSAGES } from '../../i18n/index.js'
import { DEFAULT_SITE_CONFIG, type SiteBootstrap } from '../../lib/site.js'

/*
 * The flows band (specs/website「首页 v4」R51, E36): the second claim became
 * its own strip right after the claims index — the three flow entries on the
 * left and, on the right, the branch drawing (one walked honey path to the
 * paused node, one dashed path to the queued one) above the run ledger whose
 * fourth row is the only honey row. Together with the hero's canvas the page
 * carries exactly three paused elements. The stylesheet measures (branch
 * height, node widths, the 520px fold, the ledger grid) live in
 * `shots.test.ts` next to the other file-contract tests.
 */

const BOOTSTRAP: SiteBootstrap = { config: DEFAULT_SITE_CONFIG, account: null }

function mount() {
  // The stored choice pins the language: jsdom's browser language is en-US.
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', '/')
  return render(<App bootstrap={BOOTSTRAP} />)
}

afterEach(() => {
  localStorage.clear()
})

describe('E36 the flows band follows the claims index', () => {
  it('sits directly after the claims section, the open-source band after it', () => {
    const { container } = mount()
    const claims = container.querySelector('[data-part="claims"]')
    const flows = container.querySelector('[data-part="flows"]')
    expect(claims?.nextElementSibling?.getAttribute('data-part')).toBe('flows')
    expect(flows?.nextElementSibling?.tagName.toLowerCase()).toBe('section')
    // The page order: hero, features, claims, flows, open source, faq, community.
    const main = screen.getByRole('main')
    const features = main.querySelector('[data-part="features"]')
    const follows = (a: Element | null, b: Element | null): boolean =>
      a !== null && b !== null && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    expect(follows(features, claims)).toBe(true)
    expect(follows(claims, flows)).toBe(true)
  })

  it('carries exactly three entries, one branch drawing and one run ledger', () => {
    const { container } = mount()
    const flows = container.querySelector('[data-part="flows"]')
    expect(flows?.querySelectorAll('[data-part="flow-entry"]')).toHaveLength(3)
    expect(flows?.querySelectorAll('[data-part="flow-branch"]')).toHaveLength(1)
    expect(flows?.querySelectorAll('[data-part="run-ledger"]')).toHaveLength(1)
  })

  it('is the second claim band, not part of the claims index (E36)', () => {
    mount()
    const bandTitle = screen.getByRole('heading', { level: 2, name: '固定重复的事，交给工作流' })
    expect(bandTitle.closest('[data-part="flows"]')).not.toBeNull()
    expect(bandTitle.closest('[data-part="claims"]')).toBeNull()
    const claims = document.querySelector('[data-part="claims"]')
    expect(claims?.querySelectorAll('h2')).toHaveLength(1)
  })
})

describe('E36 the branch drawing', () => {
  it('is one labelled illustration with three nodes, warn paused', () => {
    const { container } = mount()
    const branch = container.querySelector('[data-part="flow-branch"]')
    expect(branch?.getAttribute('role')).toBe('img')
    expect(branch?.getAttribute('aria-label')).toBe(MESSAGES.zh['canvas.branch.aria'])
    expect(branch?.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
    const nodes = branch?.querySelectorAll('[data-node]') ?? []
    expect([...nodes].map((node) => node.getAttribute('data-node'))).toEqual(['cond', 'warn', 'write'])
    const byId = new Map([...nodes].map((node) => [node.getAttribute('data-node'), node]))
    expect(byId.get('warn')?.getAttribute('data-state')).toBe('paused')
    expect(byId.get('warn')?.className).toContain('canvas-node-paused')
    expect(byId.get('write')?.getAttribute('data-state')).toBe('queued')
    expect(byId.get('cond')?.getAttribute('data-state')).toBeNull()
  })

  it('draws the walked upper edge and the dashed lower one, labelled', () => {
    const { container } = mount()
    const branch = container.querySelector('[data-part="flow-branch"]')
    const svg = branch?.querySelector('svg')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 720 360')
    expect(svg?.getAttribute('preserveAspectRatio')).toBe('none')
    const edges = branch?.querySelectorAll('[data-edge]') ?? []
    expect(edges).toHaveLength(2)
    expect(edges[0]?.getAttribute('data-edge')).toBe('walked')
    expect(edges[0]?.getAttribute('class')).toContain('canvas-edge-walked')
    expect(edges[1]?.getAttribute('data-edge')).toBe('pending')
    expect(edges[1]?.getAttribute('class')).toContain('canvas-edge-pending')
    const labels = branch?.querySelectorAll('.canvas-edge-label') ?? []
    expect(labels).toHaveLength(2)
    expect(labels[0]?.textContent).toBe('匹配')
    expect(labels[1]?.textContent).toBe('不匹配')
  })

  it('places the nodes on the 720x360 system, horizontal shares, vertical pixels (R51)', () => {
    const { container } = mount()
    const branch = container.querySelector('[data-part="flow-branch"]')
    const cond = branch?.querySelector<HTMLElement>('[data-node="cond"]')
    expect(Number.parseFloat(cond?.style.left ?? '')).toBeCloseTo((16 / 720) * 100, 1)
    expect(cond?.style.top).toBe('166px')
    // The two right nodes move at the 520px fold, so a stylesheet class
    // positions them, not an inline style (R51).
    const warn = branch?.querySelector<HTMLElement>('[data-node="warn"]')
    expect(warn?.style.left).toBe('')
    expect(warn?.className).toContain('canvas-node-branch-right')
    expect(warn?.style.top).toBe('40px')
    const write = branch?.querySelector<HTMLElement>('[data-node="write"]')
    expect(write?.style.top).toBe('254px')
  })
})

describe('E36 the run ledger', () => {
  it('is one labelled table of five rows, only the fourth paused', () => {
    const { container } = mount()
    const ledger = container.querySelector('[data-part="run-ledger"]')
    expect(ledger?.getAttribute('aria-label')).toBe(MESSAGES.zh['canvas.ledger.aria'])
    const rows = ledger?.querySelectorAll('[data-part="ledger-row"]') ?? []
    expect(rows).toHaveLength(5)
    for (const [index, row] of [...rows].entries()) {
      if (index === 3) {
        expect(row.getAttribute('data-state')).toBe('paused')
        expect(row.className).toContain('ledger-row-paused')
      } else {
        expect(row.getAttribute('data-state')).toBeNull()
        expect(row.className).not.toContain('ledger-row-paused')
      }
    }
  })

  it('heads the ledger with the run, the trigger and the moment', () => {
    mount()
    expect(screen.getByText('运行 047')).toBeTruthy()
    expect(screen.getByText('手动触发')).toBeTruthy()
    expect(screen.getByText('2026-12-24 09:12')).toBeTruthy()
  })

  it('writes the five rows in the spec order with the spec copy', () => {
    const { container } = mount()
    const ledger = container.querySelector('[data-part="run-ledger"]')
    const rows = [...ledger?.querySelectorAll('[data-part="ledger-row"]') ?? []]
    expect(rows.map((row) => row.children[1]?.textContent)).toEqual([
      'read-changelog',
      'draft-highlights',
      'breaking-changes?',
      'add-upgrade-warning',
      'write-release-notes.md',
    ])
    expect(rows.map((row) => row.children[2]?.textContent)).toEqual([
      'CHANGELOG.md · 214 行',
      '已起草 5 条要点',
      '"BREAKING CHANGE" × 3',
      '草稿已生成',
      '—',
    ])
    expect(rows.map((row) => row.children[3]?.textContent)).toEqual([
      '完成 · 2.1s',
      '完成 · 11.8s',
      '路由 → 匹配',
      '等待批准',
      '排队中',
    ])
    // The paused row's status carries the honey dot before the words.
    const pausedStatus = rows[3]?.children[3]
    expect(pausedStatus?.querySelector('.ledger-pause-dot')).not.toBeNull()
  })

  it('is ruled mono type under the branch drawing (R51)', () => {
    const { container } = mount()
    const ledger = container.querySelector('[data-part="run-ledger"]')
    expect(ledger?.className).toContain('font-mono')
    // 16px below the branch drawing (R51); the 14px radius and the hairline
    // are the stylesheet's (pinned in shots.test.ts).
    expect(ledger?.className).toContain('mt-4')
    for (const row of ledger?.querySelectorAll('[data-part="ledger-row"]') ?? []) {
      // Four columns: 24px number, step name, detail, status.
      expect(row.children).toHaveLength(4)
    }
  })
})

describe('R51 the band around the two columns', () => {
  it('lays the band out: subtle ground, ruled edges, 104px of air', () => {
    const { container } = mount()
    const flows = container.querySelector('[data-part="flows"]')
    for (const token of [
      'bg-[color:var(--bg-subtle)]',
      'border-y',
      'border-[color:var(--border)]',
      'py-[104px]',
    ]) {
      expect(flows?.className).toContain(token)
    }
    // Left-aligned shared title, then 48px to the two-column grid.
    const heading = flows?.querySelector('h2')
    expect(heading?.className).not.toContain('text-center')
    expect(heading?.className).toContain('text-[28px]')
    const grid = container.querySelector('[data-part="flow-branch"]')?.parentElement?.parentElement
    for (const token of ['mt-12', 'grid', 'grid-cols-1', 'lg:grid-cols-12', 'lg:gap-16']) {
      expect(grid?.className).toContain(token)
    }
  })

  it('gives the left column 5/12 and the drawing column 7/12, one column below 1024px', () => {
    const { container } = mount()
    const entries = container.querySelector('[data-part="flow-entry"]')?.parentElement
    expect(entries?.className).toContain('lg:col-span-5')
    const drawings = container.querySelector('[data-part="flow-branch"]')?.parentElement
    expect(drawings?.className).toContain('lg:col-span-7')
  })

  it('measures the three entries: strong rules, 20px rows, the R51 type', () => {
    const { container } = mount()
    const entries = [...container.querySelectorAll('[data-part="flow-entry"]')]
    expect(entries).toHaveLength(3)
    for (const [index, entry] of entries.entries()) {
      expect(entry.className).toContain('border-t')
      expect(entry.className).toContain('border-[color:var(--border-strong)]')
      expect(entry.className).toContain('py-5')
      if (index === entries.length - 1) {
        expect(entry.className).toContain('border-b-[color:var(--border-strong)]')
      }
      const name = entry.querySelector('h3')
      expect(name?.className).toContain('text-[16px]')
      expect(name?.className).toContain('font-medium')
      expect(entry.querySelector('.font-mono')?.className).toContain('text-[12px]')
      // The body sits 8px under the number-and-name row (R51's measures).
      const body = name?.parentElement?.nextElementSibling
      expect(body?.className).toContain('mt-2')
      expect(body?.className).toContain('text-[14.5px]')
      expect(body?.className).toContain('text-[color:var(--text-2)]')
    }
  })

  it('writes the band and its entries from the spec copy', () => {
    mount()
    expect(screen.getByRole('heading', { level: 2, name: '固定重复的事，交给工作流' })).toBeTruthy()
    expect(screen.getByText('流程画在画布上，每一步都确定。')).toBeTruthy()
    for (const name of ['按画布执行', '条件分支', '等你批准']) {
      expect(screen.getByRole('heading', { level: 3, name })).toBeTruthy()
    }
    expect(screen.getByText('每一步做什么、按什么顺序，画布上一目了然；读、写与运行都有记录。')).toBeTruthy()
    expect(screen.getByText('走哪条路由条件决定，同样的输入走同样的路。')).toBeTruthy()
    expect(screen.getByText('需要人确认的步骤会停下来，批准后才继续。')).toBeTruthy()
  })
})

describe('E36 exactly three paused elements on the page', () => {
  it('counts the hero node, the branch node and the ledger row, nothing else', () => {
    const { container } = mount()
    const paused = [...container.querySelectorAll('[data-state="paused"]')]
    expect(paused).toHaveLength(3)
    expect(paused[0]?.closest('[data-part="hero-canvas"]')).not.toBeNull()
    expect(paused[1]?.closest('[data-part="flow-branch"]')).not.toBeNull()
    expect(paused[2]?.closest('[data-part="run-ledger"]')).not.toBeNull()
  })
})

describe('E36 the copy exists in both languages', () => {
  it('gives every branch and ledger key a non-empty English string', () => {
    const keys = Object.keys(MESSAGES.zh).filter((key) => key.startsWith('canvas.branch.') || key.startsWith('canvas.ledger.'))
    expect(keys.length).toBeGreaterThanOrEqual(20)
    for (const key of keys) {
      expect(MESSAGES.en[key as keyof typeof MESSAGES.en], key).toBeTruthy()
    }
    expect(MESSAGES.en['canvas.branch.aria']).toBe(
      'Branching on a condition: one path waits for approval, one queues',
    )
    expect(MESSAGES.en['canvas.ledger.row4.status']).toBe('waiting for approval')
    expect(MESSAGES.en['canvas.ledger.row3.status']).toBe('route → matches')
    expect(MESSAGES.en['canvas.ledger.run']).toBe('run 047')
    expect(MESSAGES.en['canvas.ledger.trigger']).toBe('manual')
  })
})
