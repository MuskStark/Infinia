import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BridgeClient, InitialCall } from './bridge/client.js'
import type { ToolResult } from './bridge/result.js'
import { ExcelBridgeProvider } from './bridge/react.js'
import { outputValidationError } from './plan.js'
import { defaultOutputDir, initialWizardState, type WizardState } from './state.js'
import type { Plan, SheetInfo } from './types.js'
import { Wizard } from './wizard/Wizard.js'

/** Native file/folder picking through the host (specs/excel R36, examples E29, E30, E33; card R9.9). */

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

interface BridgeOverrides {
  canPickPath?: boolean
  pickPath?: (kind: 'file' | 'directory') => Promise<string | null>
  initial?: BridgeClient['initial']
  analyze?: () => Promise<ToolResult>
  browse?: (options: BrowseOptions) => Promise<ToolResult>
}

function makeBridge(overrides: BridgeOverrides = {}): BridgeClient {
  return {
    ready: true,
    locale: 'zh',
    theme: 'light',
    initial: overrides.initial ?? null,
    canPickPath: overrides.canPickPath ?? false,
    pickPath: vi.fn(overrides.pickPath ?? (() => Promise.resolve(null))),
    analyze: vi.fn(overrides.analyze ?? (() => Promise.resolve(ok({ source: 'orders.xlsx', sheets: SHEETS })))),
    estimate: vi.fn(() => Promise.resolve(ok({ fileCount: 3, files: ESTIMATE_FILES, truncated: false }))),
    split: vi.fn(() =>
      Promise.resolve(ok({ outputDir: 'split/orders/', fileCount: 3, files: ESTIMATE_FILES.map(file => file.name) })),
    ),
    browse: vi.fn(
      overrides.browse ??
        (options =>
          Promise.resolve(
            options.kind === 'workbook' || options.kind === undefined
              ? ok({ entries: [{ path: 'orders.xlsx', kind: 'file', size: 1024 }] })
              : ok({ entries: [] }),
          )),
    ),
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

/** Picks orders.xlsx and configures Orders by 「Region」, Notes unchecked, prefix q1, 下一步. */
async function walkToPreview(bridge: BridgeClient): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
  fireEvent.click(await screen.findByRole('option', { name: /orders\.xlsx/ }))
  await screen.findByRole('button', { name: '拆分依据 · Orders' })
  fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Orders' }))
  fireEvent.click(await screen.findByRole('option', { name: '「Region」列的值' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
  fireEvent.change(screen.getByLabelText('文件名前缀'), { target: { value: 'q1' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  await screen.findByRole('button', { name: '开始拆分' })
}

describe('native file pick (specs/excel R36, E29 / E36)', () => {
  it('the entry is on the step itself: 「从电脑中选择…」 needs no open picker and proceeds like a pick from the list', async () => {
    const bridge = makeBridge({ canPickPath: true, pickPath: () => Promise.resolve('/Users/u/Desktop/orders.xlsx') })
    renderWizard(bridge)

    // E36: on 选择文件 with the picker closed, and seeing it cost no listing.
    fireEvent.click(await screen.findByRole('button', { name: '从电脑中选择…' }))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()

    await waitFor(() => expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledWith('file')
    await waitFor(() => expect(vi.mocked(bridge.analyze)).toHaveBeenCalledWith('/Users/u/Desktop/orders.xlsx'))

    // The analyse answer lands on 复杂拆分; the source strip shows the absolute path and,
    // with no picker entry behind it, no size.
    expect(await screen.findByRole('button', { name: '拆分依据 · Orders' })).toBeTruthy()
    expect(screen.getByText('/Users/u/Desktop/orders.xlsx')).toBeTruthy()
    expect(screen.queryByText(/KB|MB|\d+ B/)).toBeNull()
    expect(vi.mocked(bridge.analyze)).toHaveBeenCalledTimes(1)
  })

  it('E36: the picker does not repeat the entry, and one press on the step button works while it is open', async () => {
    const bridge = makeBridge({ canPickPath: true, pickPath: () => Promise.resolve('/Users/u/Desktop/orders.xlsx') })
    renderWizard(bridge)

    fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
    const picker = await screen.findByRole('group', { name: '选择文件' })
    expect(picker.textContent).not.toContain('从电脑中选择')
    // A real press on a control outside an open picker: the press reaches the document, the
    // click that follows is swallowed by the inert content. jsdom lays nothing out, so the
    // button's box is spelled out.
    const native = screen.getByRole('button', { name: '从电脑中选择…' })
    vi.spyOn(native, 'getBoundingClientRect').mockReturnValue({ left: 700, top: 20, right: 820, bottom: 52 } as DOMRect)
    fireEvent.pointerDown(native, { clientX: 760, clientY: 36 })

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    await waitFor(() => expect(vi.mocked(bridge.analyze)).toHaveBeenCalledWith('/Users/u/Desktop/orders.xlsx'))
    expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledTimes(1)
  })

  it('E36: the button is disabled while the workbook is being read', async () => {
    let finish!: (result: ToolResult) => void
    const bridge = makeBridge({
      canPickPath: true,
      pickPath: () => Promise.resolve('/Users/u/Desktop/orders.xlsx'),
      analyze: () => new Promise<ToolResult>((resolve) => { finish = resolve }),
    })
    renderWizard(bridge)

    fireEvent.click(await screen.findByRole('button', { name: '从电脑中选择…' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '从电脑中选择…' })).toHaveProperty('disabled', true))
    finish(ok({ source: '/Users/u/Desktop/orders.xlsx', sheets: SHEETS }))
    expect(await screen.findByRole('button', { name: '拆分依据 · Orders' })).toBeTruthy()
  })

  it('a cancelled dialog keeps the field value and never calls analyze', async () => {
    const bridge = makeBridge({
      canPickPath: true,
      pickPath: () => Promise.resolve(null),
      initial: { tool: 'analyze', input: { path: 'fake.xlsx' }, result: fail('NOT_A_WORKBOOK', 'not a zip') },
    })
    renderWizard(bridge)

    fireEvent.click(await screen.findByRole('button', { name: '从电脑中选择…' }))

    await waitFor(() => expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(bridge.analyze)).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
    // Still on 选择文件: the field keeps its value and the picker can be opened.
    expect(screen.getByRole('button', { name: 'Excel 文件 fake.xlsx' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Excel 文件 fake.xlsx' }))
    expect(await screen.findByRole('combobox', { name: '搜索工作簿' })).toBeTruthy()
  })

  it('with no project the button is still offered and still works; the empty listing is a note, not an error (E35)', async () => {
    const bridge = makeBridge({
      canPickPath: true,
      pickPath: () => Promise.resolve('/Users/u/Desktop/orders.xlsx'),
      browse: () => Promise.resolve(fail('WORKSPACE_UNAVAILABLE', 'no workspace')),
    })
    renderWizard(bridge)

    // The entry never depended on a project: it is on the step, picker closed.
    expect(await screen.findByRole('button', { name: '从电脑中选择…' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Excel 文件' }))
    const note = await screen.findByRole('status')
    expect(note.textContent).toContain('没有可用的工作区，列不出项目里的文件；可以直接从电脑中选择。')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.keyDown(screen.getByRole('combobox', { name: '搜索工作簿' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: '从电脑中选择…' }))
    await waitFor(() => expect(vi.mocked(bridge.analyze)).toHaveBeenCalledWith('/Users/u/Desktop/orders.xlsx'))
    expect(await screen.findByRole('button', { name: '拆分依据 · Orders' })).toBeTruthy()
  })

  it('E35: without the host pick a missing project stays an error', async () => {
    const bridge = makeBridge({ browse: () => Promise.resolve(fail('WORKSPACE_UNAVAILABLE', 'no workspace')) })
    renderWizard(bridge)

    fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('没有可用的工作区，请先打开一个项目。')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('button', { name: '从电脑中选择…' })).toBeNull()
  })
})

describe('native folder pick (specs/excel R36, E30 / E36)', () => {
  it('the entry is on the output-directory row: the chosen absolute folder lands in 输出目录 with a slash and goes into split', async () => {
    const bridge = makeBridge({ canPickPath: true, pickPath: () => Promise.resolve('/Users/u/Documents/out') })
    renderWizard(bridge)
    await walkToPreview(bridge)

    // E36: the row reads input, 浏览…, 从电脑中选择文件夹… — no picker has to be opened first.
    const row = screen.getByRole('button', { name: '浏览…' }).parentElement
    expect(Array.from(row?.querySelectorAll('button') ?? []).map((button) => button.textContent)).toEqual([
      '浏览…',
      '从电脑中选择文件夹…',
    ])
    fireEvent.click(screen.getByRole('button', { name: '从电脑中选择文件夹…' }))

    const input = screen.getByLabelText('输出目录') as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('/Users/u/Documents/out/'))
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledWith('directory')

    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    await waitFor(() => expect(vi.mocked(bridge.split)).toHaveBeenCalledWith(Q1_PLAN, '/Users/u/Documents/out/'))
  })

  it('E36: the folder picker does not repeat the entry', async () => {
    const bridge = makeBridge({ canPickPath: true, pickPath: () => Promise.resolve(null) })
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    const picker = await screen.findByRole('group', { name: '选择输出目录' })
    expect(picker.textContent).not.toContain('从电脑中选择')
    expect(vi.mocked(bridge.pickPath)).not.toHaveBeenCalled()

    // While the folder picker is open, one press on the row button is enough (E36).
    const native = screen.getByRole('button', { name: '从电脑中选择文件夹…' })
    vi.spyOn(native, 'getBoundingClientRect').mockReturnValue({ left: 700, top: 20, right: 900, bottom: 52 } as DOMRect)
    fireEvent.pointerDown(native, { clientX: 800, clientY: 36 })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    await waitFor(() => expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledWith('directory')
  })

  it('a cancelled folder dialog leaves the output directory untouched', async () => {
    const bridge = makeBridge({ canPickPath: true, pickPath: () => Promise.resolve(null) })
    renderWizard(bridge)
    await walkToPreview(bridge)

    fireEvent.click(screen.getByRole('button', { name: '从电脑中选择文件夹…' }))

    await waitFor(() => expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledTimes(1))
    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('split/orders/')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(vi.mocked(bridge.split)).not.toHaveBeenCalled()
  })

  it('E35: with no project the folder listing is a note too, and the row button is offered', async () => {
    const bridge = makeBridge({
      canPickPath: true,
      pickPath: kind => Promise.resolve(kind === 'file' ? '/Users/u/Desktop/orders.xlsx' : null),
      browse: () => Promise.resolve(fail('WORKSPACE_UNAVAILABLE', 'no workspace')),
    })
    renderWizard(bridge)

    fireEvent.click(await screen.findByRole('button', { name: '从电脑中选择…' }))
    await screen.findByRole('button', { name: '拆分依据 · Orders' })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    await screen.findByRole('button', { name: '开始拆分' })
    expect(screen.getByRole('button', { name: '从电脑中选择文件夹…' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))

    await screen.findByRole('listbox', { name: '选择输出目录' })
    expect(screen.queryByRole('alert')).toBeNull()
    const note = await screen.findByRole('status')
    expect(note.textContent).toContain('没有可用的工作区，列不出项目里的文件；可以直接从电脑中选择。')
    // Nothing to create a subfolder in, so the row is not offered at all.
    expect(screen.queryByText('新建子文件夹…')).toBeNull()
    fireEvent.keyDown(screen.getByRole('listbox', { name: '选择输出目录' }), { key: 'ArrowDown' })
    fireEvent.keyDown(screen.getByRole('listbox', { name: '选择输出目录' }), { key: 'Enter' })
    expect(screen.queryByPlaceholderText('新文件夹名称')).toBeNull()
    // A cancelled dialog leaves the default directory alone.
    fireEvent.click(screen.getByRole('button', { name: '从电脑中选择文件夹…' }))
    await waitFor(() => expect(vi.mocked(bridge.pickPath)).toHaveBeenCalledWith('directory'))
    expect((screen.getByLabelText('输出目录') as HTMLInputElement).value).toBe('/Users/u/Desktop/split/orders/')
  })
})

describe('without the host capability (specs/excel R36, E33)', () => {
  it('neither step offers the native buttons and pickPath is never called', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)

    expect(screen.queryByRole('button', { name: '从电脑中选择…' })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
    await screen.findByRole('combobox', { name: '搜索工作簿' })
    fireEvent.keyDown(screen.getByRole('combobox', { name: '搜索工作簿' }), { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()

    await walkToPreview(bridge)
    expect(screen.queryByRole('button', { name: '从电脑中选择文件夹…' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }))
    await screen.findByRole('listbox', { name: '选择输出目录' })
    expect(screen.queryByRole('button', { name: '从电脑中选择文件夹…' })).toBeNull()
    expect(vi.mocked(bridge.pickPath)).not.toHaveBeenCalled()
  })
})

describe('absolute paths in the wizard model (specs/excel R36)', () => {
  function stateOf(outputDir: string): WizardState {
    return { ...initialWizardState, sourcePath: 'orders.xlsx', outputDir }
  }

  it('outputValidationError rejects a filesystem root, accepts any other absolute directory', () => {
    expect(outputValidationError(stateOf('/'))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(stateOf('C:\\'))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(stateOf('C:/'))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(stateOf('  /  '))).toBe('INVALID_OUTPUT_DIR')
    expect(outputValidationError(stateOf('/out'))).toBeNull()
    expect(outputValidationError(stateOf('C:\\out'))).toBeNull()
  })

  it('defaultOutputDir splits at the last separator of either kind', () => {
    expect(defaultOutputDir('/Users/u/Desktop/orders.xlsx')).toBe('/Users/u/Desktop/split/orders/')
    expect(defaultOutputDir('C:\\books\\orders.xlsx')).toBe('C:\\books\\split\\orders\\')
    expect(defaultOutputDir('orders.xlsx')).toBe('split/orders/')
    expect(defaultOutputDir('notes/a.xlsx')).toBe('notes/split/a/')
  })
})
