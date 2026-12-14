import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BridgeClient } from './bridge/client.js'
import type { ToolResult } from './bridge/result.js'
import { ExcelBridgeProvider } from './bridge/react.js'
import type { Plan } from './types.js'
import type { SheetInfo } from './types.js'
import { Wizard } from './wizard/Wizard.js'

const SHEETS: SheetInfo[] = [
  {
    name: 'Orders',
    columns: [
      { index: 0, header: 'Region' },
      { index: 1, header: 'Amount' },
      { index: 2, header: 'Date' },
    ],
  },
  { name: 'Notes', columns: [{ index: 0, header: 'Note' }] },
]

const ESTIMATE_FILES = [
  { name: 'q1_orders_East.xlsx', sheetCount: 1, rows: 2 },
  { name: 'q1_orders_INVALID.xlsx', sheetCount: 1, rows: 1 },
  { name: 'q1_orders_West.xlsx', sheetCount: 1, rows: 1 },
]

const Q1_PLAN: Plan = {
  source: 'orders.xlsx',
  filePrefix: 'q1',
  by: { mode: 'rules', rules: [{ sheet: 'Orders', column: 0 }] },
}

afterEach(() => {
  cleanup()
})

function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, data }
}

function fail(code: string, message: string): ToolResult {
  return { ok: false, code, message }
}

type BrowseOptions = { path?: string; kind?: 'workbook' | 'directory' }

/** Default answers: orders.xlsx at the root; folders `data` → `2026` and an empty `notes`. */
function defaultBrowse(options: BrowseOptions): ToolResult {
  if (options.kind === 'workbook' || options.kind === undefined) {
    return ok({ entries: [{ path: 'orders.xlsx', kind: 'file', size: 1024 }, { path: 'notes/book.xlsx', kind: 'file', size: 2048 }] })
  }
  if (options.path === undefined) return ok({ entries: [{ path: 'data', kind: 'directory' }, { path: 'notes', kind: 'directory' }] })
  if (options.path === 'data') return ok({ entries: [{ path: 'data/2026', kind: 'directory' }] })
  return ok({ entries: [] })
}

interface BridgeOverrides {
  ready?: boolean
  initial?: BridgeClient['initial']
  analyze?: () => Promise<ToolResult>
  estimate?: () => Promise<ToolResult>
  split?: () => Promise<ToolResult>
  browse?: (options: BrowseOptions) => Promise<ToolResult>
}

function makeBridge(overrides: BridgeOverrides = {}): BridgeClient {
  return {
    ready: overrides.ready ?? true,
    locale: 'zh',
    theme: 'light',
    initial: overrides.initial ?? null,
    canPickPath: false,
    pickPath: vi.fn(() => Promise.resolve(null)),
    analyze: vi.fn(overrides.analyze ?? (() => Promise.resolve(ok({ source: 'orders.xlsx', sheets: SHEETS })))),
    estimate: vi.fn(overrides.estimate ?? (() => Promise.resolve(ok({ fileCount: 3, files: ESTIMATE_FILES, truncated: false })))),
    split: vi.fn(overrides.split ?? (() => Promise.resolve(ok({ outputDir: 'split/orders/', fileCount: 3, files: ESTIMATE_FILES.map(file => file.name) })))),
    browse: vi.fn(overrides.browse ?? (options => Promise.resolve(defaultBrowse(options)))),
    tellAssistant: vi.fn(() => Promise.resolve()),
  }
}

function renderWizard(bridge: BridgeClient): void {
  render(
    <ExcelBridgeProvider client={bridge}>
      <Wizard />
    </ExcelBridgeProvider>,
  )
}

async function openPicker(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
  await screen.findByRole('combobox', { name: '搜索工作簿' })
}

/** Picks orders.xlsx and configures Orders by 「Region」, Notes unchecked, prefix q1, 下一步. */
async function walkToPreview(bridge: BridgeClient): Promise<void> {
  await openPicker()
  fireEvent.click(await screen.findByRole('option', { name: /orders\.xlsx/ }))
  await screen.findByText('orders.xlsx')
  fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Orders' }))
  fireEvent.click(await screen.findByRole('option', { name: '「Region」列的值' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
  fireEvent.change(screen.getByLabelText('文件名前缀'), { target: { value: 'q1' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  await screen.findByRole('button', { name: '开始拆分' })
}

describe('choosing a file (E26, R30)', () => {
  function fakeBrowse(options: BrowseOptions): ToolResult {
    if (options.kind === 'workbook' || options.kind === undefined) {
      return ok({ entries: [{ path: 'fake.xlsx', kind: 'file' }] })
    }
    return ok({ entries: [] })
  }

  it('a failed analyze stays on 选择文件 with the path in the field and the alert', async () => {
    const bridge = makeBridge({
      analyze: () => Promise.resolve(fail('NOT_A_WORKBOOK', 'not a zip')),
      browse: options => Promise.resolve(fakeBrowse(options)),
    })
    renderWizard(bridge)
    await openPicker()
    fireEvent.click(await screen.findByRole('option', { name: /fake\.xlsx/ }))
    const field = await screen.findByRole('button', { name: 'Excel 文件 fake.xlsx' })
    expect(field.textContent).toContain('fake.xlsx')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('文件不是有效的 .xlsx 工作簿。')
    // The alert carries the manual-entry link and replaces the hint line (frame F of the mockup).
    expect(within(alert).getByRole('button', { name: '手动输入路径' })).toBeTruthy()
    expect(screen.queryByText(/只能选择当前项目目录中的文件/)).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
    expect(vi.mocked(bridge.estimate)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.analyze)).toHaveBeenCalledTimes(1)
  })

  it('R30: a failed analyze pair opens on 选择文件 with the path in the field and the alert', () => {
    const bridge = makeBridge({
      initial: { tool: 'analyze', input: { path: 'fake.xlsx' }, result: fail('NOT_A_WORKBOOK', 'not a zip') },
    })
    renderWizard(bridge)
    const field = screen.getByRole('button', { name: 'Excel 文件 fake.xlsx' })
    expect(field.textContent).toContain('fake.xlsx')
    expect(screen.getByRole('alert').textContent).toContain('文件不是有效的 .xlsx 工作簿。')
    expect(screen.queryByRole('table')).toBeNull()
    expect(vi.mocked(bridge.analyze)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
  })
})

describe('file picker (E22)', () => {
  function e22Browse(options: BrowseOptions): ToolResult {
    if (options.kind === 'workbook' || options.kind === undefined) {
      return ok({
        entries: [
          { path: 'a.xlsx', kind: 'file', size: 1 },
          { path: 'notes/deep/u.xlsx', kind: 'file', size: 3 },
          { path: 'notes/t.xlsx', kind: 'file', size: 2 },
        ],
      })
    }
    if (options.path === undefined) return ok({ entries: [{ path: 'data', kind: 'directory' }, { path: 'notes', kind: 'directory' }] })
    if (options.path === 'notes') return ok({ entries: [{ path: 'notes/deep', kind: 'directory' }] })
    return ok({ entries: [] })
  }

  it('lists folders first with their workbook counts, then the direct files', async () => {
    const bridge = makeBridge({ browse: options => Promise.resolve(e22Browse(options)) })
    renderWizard(bridge)
    await openPicker()

    const rows = screen.getAllByRole('option')
    expect(rows).toHaveLength(3)
    expect(rows[0]?.textContent).toBe('data')
    expect(rows[1]?.textContent).toContain('notes')
    expect(rows[1]?.textContent).toContain('2 个工作簿')
    expect(rows[2]?.textContent).toContain('a.xlsx')
    const up = screen.getByRole('button', { name: '上级' }) as HTMLButtonElement
    expect(up.disabled).toBe(true)
    expect(screen.getByRole('navigation', { name: '路径' }).textContent).toBe('工作区')

    fireEvent.click(screen.getByRole('option', { name: /notes/ }))
    await waitFor(() => expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory', path: 'notes' }))
    const inside = await screen.findAllByRole('option')
    expect(inside).toHaveLength(2)
    expect(inside[0]?.textContent).toContain('deep')
    expect(inside[1]?.textContent).toContain('t.xlsx')
    expect(screen.queryByText(/u\.xlsx/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '上级' }))
    expect(await screen.findByRole('option', { name: 'data' })).toBeTruthy()
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledTimes(3)
  })

  it('keeps the folders when the folder listing arrives before the workbook list', async () => {
    const bridge = makeBridge({
      browse: options =>
        new Promise(resolve => {
          // The recursive workbook listing is the slow call; the folder listing answers first.
          setTimeout(() => resolve(e22Browse(options)), options.kind === 'workbook' ? 30 : 0)
        }),
    })
    renderWizard(bridge)
    await openPicker()

    const rows = await screen.findAllByRole('option')
    expect(rows.map(row => row.textContent)).toEqual(['data', 'notes2 个工作簿', 'a.xlsx1 B'])
    expect(screen.getByRole('option', { name: /a\.xlsx/ }).getAttribute('aria-selected')).toBe('false')
  })

  it('searching filters the whole workbook list client-side without a request', async () => {
    const bridge = makeBridge({ browse: options => Promise.resolve(e22Browse(options)) })
    renderWizard(bridge)
    await openPicker()

    const search = screen.getByRole('combobox', { name: '搜索工作簿' })
    fireEvent.change(search, { target: { value: 'T.X' } })
    const rows = await screen.findAllByRole('option')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('t.xlsx')
    expect(rows[0]?.textContent).toContain('notes')
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledTimes(2)
  })

  it('R24: the search box holds focus, arrows highlight, Enter picks, Escape closes back to the field', async () => {
    const keyboardBrowse = (options: BrowseOptions): ToolResult => {
      if (options.kind === 'workbook' || options.kind === undefined) {
        return ok({ entries: [{ path: 'a.xlsx', kind: 'file', size: 1 }, { path: 'b.xlsx', kind: 'file', size: 2 }] })
      }
      return ok({ entries: [] })
    }
    const bridge = makeBridge({ browse: options => Promise.resolve(keyboardBrowse(options)), analyze: () => Promise.resolve(fail('NOT_FOUND', 'missing')) })
    renderWizard(bridge)
    await openPicker()

    const search = screen.getByRole('combobox', { name: '搜索工作簿' })
    expect(document.activeElement).toBe(search)
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    let rows = screen.getAllByRole('option')
    expect(rows[0]?.className).toContain('is-hl')
    expect(rows[1]?.className).not.toContain('is-hl')
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    rows = screen.getAllByRole('option')
    expect(rows[1]?.className).toContain('is-hl')
    fireEvent.keyDown(search, { key: 'Enter' })
    await waitFor(() => expect(vi.mocked(bridge.analyze)).toHaveBeenCalledWith('b.xlsx'))
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件 b.xlsx' }))
    fireEvent.keyDown(screen.getByRole('combobox', { name: '搜索工作簿' }), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Excel 文件 b.xlsx' }))
  })
})

describe('folder picker (E25)', () => {
  it('navigates cached folders with one call per new level and writes the trailing slash', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToPreview(bridge)
    const callsBefore = vi.mocked(bridge.browse).mock.calls.length

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('option', { name: 'data' })
    expect(vi.mocked(bridge.browse).mock.calls.length).toBe(callsBefore)
    const choose = screen.getByRole('button', { name: '选择此目录' }) as HTMLButtonElement
    expect(choose.disabled).toBe(true)

    fireEvent.click(screen.getByRole('option', { name: 'data' }))
    await waitFor(() => expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory', path: 'data' }))
    fireEvent.click(await screen.findByRole('option', { name: '2026' }))
    await waitFor(() => expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory', path: 'data/2026' }))
    const chooseDir = await screen.findByRole('button', { name: '选择此目录' })
    expect((chooseDir as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(chooseDir)

    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('data/2026/')
    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    await waitFor(() => expect(vi.mocked(bridge.split)).toHaveBeenCalledWith(Q1_PLAN, 'data/2026/'))
    expect(await screen.findByText('拆分完成')).toBeTruthy()
  })

  it('creates a subfolder virtually, without any browse call', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('option', { name: 'data' })
    const callsAfterOpen = vi.mocked(bridge.browse).mock.calls.length
    fireEvent.click(screen.getByRole('option', { name: 'data' }))
    fireEvent.click(await screen.findByRole('option', { name: '2026' }))
    await waitFor(() => expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory', path: 'data/2026' }))
    const callsBeforeCreate = vi.mocked(bridge.browse).mock.calls.length

    fireEvent.click(screen.getByRole('option', { name: '新建子文件夹…' }))
    const input = await screen.findByLabelText('新文件夹名称')
    fireEvent.change(input, { target: { value: 'q1' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('navigation', { name: '路径' }).textContent?.endsWith('q1')).toBe(true)
    expect(vi.mocked(bridge.browse).mock.calls.length).toBe(callsBeforeCreate)

    fireEvent.click(screen.getByRole('button', { name: '选择此目录' }))
    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('data/2026/q1/')
    expect(vi.mocked(bridge.browse).mock.calls.length).toBe(callsAfterOpen + 2)
  })

  it('取消 and Esc leave the output directory untouched', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('option', { name: 'data' })
    fireEvent.click(screen.getByRole('option', { name: 'data' }))
    fireEvent.click(await screen.findByRole('option', { name: '2026' }))
    fireEvent.click(await screen.findByRole('button', { name: '取消' }))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('split/orders/')

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('option', { name: 'data' })
    fireEvent.click(screen.getByRole('option', { name: 'data' }))
    fireEvent.click(await screen.findByRole('option', { name: '2026' }))
    const listbox = await screen.findByRole('listbox', { name: '选择输出目录' })
    fireEvent.keyDown(listbox, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('split/orders/')
  })

  it('shows workbook counts on the folders, and 上级 goes one level up', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('option', { name: 'data' })
    expect(screen.getByRole('option', { name: /notes/ }).textContent).toContain('1 个工作簿')
    expect(screen.getByRole('option', { name: 'data' }).textContent).toBe('data')
    const callsBefore = vi.mocked(bridge.browse).mock.calls.length

    fireEvent.click(screen.getByRole('option', { name: 'data' }))
    fireEvent.click(await screen.findByRole('option', { name: '2026' }))
    await waitFor(() =>
      expect(screen.getByRole('navigation', { name: '路径' }).textContent?.endsWith('2026')).toBe(true),
    )
    expect(screen.getByText('这里没有子文件夹。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '上级' }))
    expect(await screen.findByRole('option', { name: '2026' })).toBeTruthy()
    expect(screen.getByRole('navigation', { name: '路径' }).textContent).toBe('工作区›data')
    expect(screen.queryByText('这里没有子文件夹。')).toBeNull()
    // One call per new level only: the listings of both levels were already cached.
    expect(vi.mocked(bridge.browse).mock.calls.length).toBe(callsBefore + 2)
  })
})

describe('complex-split validation (E24) and output directory (E25)', () => {
  it('stops 下一步 with the localized alerts and never calls estimate', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await openPicker()
    fireEvent.click(await screen.findByRole('option', { name: /orders\.xlsx/ }))
    await screen.findByText('orders.xlsx')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Orders' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('alert').textContent).toContain('至少让一张工作表整表输出或按列拆分。')
    expect(vi.mocked(bridge.estimate)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
    fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Notes' }))
    fireEvent.click(await screen.findByRole('option', { name: '附加到每个输出文件' }))
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('alert').textContent).toContain('至少让一张工作表整表输出或按列拆分。')
    expect(vi.mocked(bridge.estimate)).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Orders' }))
    fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Orders' }))
    fireEvent.click(await screen.findByRole('option', { name: '「Region」列的值' }))
    fireEvent.change(screen.getByLabelText('表头行 · Orders'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('alert').textContent).toContain('表头行必须是大于 0 的整数。')
    expect(vi.mocked(bridge.estimate)).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('表头行 · Orders'), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText('文件名前缀'), { target: { value: 'a/b' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    expect(screen.getByRole('alert').textContent).toContain('/')
    expect(vi.mocked(bridge.estimate)).not.toHaveBeenCalled()
  })

  it('the project root itself is rejected as the output directory (E25, last bullet)', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.change(screen.getByLabelText('输出目录'), { target: { value: '.' } })
    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    expect(screen.getByRole('alert').textContent).toContain(
      '请填写项目目录下的一个子目录，或电脑上的一个完整目录（不能只是根目录）。',
    )
    expect(vi.mocked(bridge.split)).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '开始拆分' })).toBeTruthy()
  })
})
