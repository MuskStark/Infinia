import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

const DEFAULT_PLAN: Plan = {
  source: 'orders.xlsx',
  by: {
    mode: 'rules',
    rules: [
      { sheet: 'Orders', whole: true },
      { sheet: 'Notes', whole: true },
    ],
  },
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

function workbookAnswer(): ToolResult {
  return ok({ entries: [{ path: 'orders.xlsx', kind: 'file', size: 1024 }, { path: 'notes/book.xlsx', kind: 'file', size: 2048 }] })
}

function directoryAnswer(path?: string): ToolResult {
  if (path === undefined) return ok({ entries: [{ path: 'notes', kind: 'directory' }] })
  return ok({ entries: [] })
}

interface BridgeOverrides {
  ready?: boolean
  initial?: BridgeClient['initial']
  analyze?: () => Promise<ToolResult>
  estimate?: () => Promise<ToolResult>
  split?: () => Promise<ToolResult>
  browse?: (options: { path?: string; kind?: 'workbook' | 'directory' }) => Promise<ToolResult>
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
    browse: vi.fn(overrides.browse ?? (options => Promise.resolve(options.kind === 'workbook' ? workbookAnswer() : directoryAnswer(options.path)))),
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

/** Opens the file picker and picks orders.xlsx; the wizard lands on 复杂拆分. */
async function pickOrders(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Excel 文件' }))
  fireEvent.click(await screen.findByRole('option', { name: /orders\.xlsx/ }))
  await screen.findByText('orders.xlsx')
}

/** Orders by 「Region」, Notes unchecked, prefix q1, 下一步; waits for the estimate call. */
async function configureQ1AndPressNext(bridge: BridgeClient): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Orders' }))
  fireEvent.click(await screen.findByRole('option', { name: '「Region」列的值' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
  fireEvent.change(screen.getByLabelText('文件名前缀'), { target: { value: 'q1' } })
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  await waitFor(() => expect(vi.mocked(bridge.estimate)).toHaveBeenCalledTimes(1))
}

async function walkToPreview(bridge: BridgeClient): Promise<void> {
  await pickOrders()
  await configureQ1AndPressNext(bridge)
  await screen.findByRole('button', { name: '开始拆分' })
}

async function walkToDone(bridge: BridgeClient): Promise<void> {
  await walkToPreview(bridge)
  fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
  await screen.findByText('拆分完成')
}

describe('wizard (E23 happy path)', () => {
  it('picks the file, splits Orders by Region and runs estimate then split', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)

    await walkToPreview(bridge)

    expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'workbook' })
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory' })
    expect(vi.mocked(bridge.analyze)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.analyze)).toHaveBeenCalledWith('orders.xlsx')
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledWith(Q1_PLAN)

    expect(screen.getByText('将生成 3 个文件')).toBeTruthy()
    for (const file of ESTIMATE_FILES) expect(screen.getByText(file.name)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    await screen.findByText('拆分完成')
    expect(vi.mocked(bridge.split)).toHaveBeenCalledWith(Q1_PLAN, 'split/orders/')
    expect(screen.getByText(/已写出 3 个文件到/)).toBeTruthy()
    expect(screen.getByText('split/orders/')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '告诉助手' }))
    await waitFor(() => expect(vi.mocked(bridge.tellAssistant)).toHaveBeenCalledTimes(1))
    const text = vi.mocked(bridge.tellAssistant).mock.calls[0]?.[0] ?? ''
    expect(text).toContain('orders.xlsx')
    expect(text).toContain('split/orders/')
    expect(text).toContain('3')
    expect(screen.getByText('已放入输入框')).toBeTruthy()

    expect(vi.mocked(bridge.analyze)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.split)).toHaveBeenCalledTimes(1)
  })

  it('E23: pressing 下一步 on the untouched split sends whole-sheet rules for every sheet', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await pickOrders()
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(vi.mocked(bridge.estimate)).toHaveBeenCalledTimes(1))
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledWith(DEFAULT_PLAN)
    expect(await screen.findByRole('button', { name: '开始拆分' })).toBeTruthy()
  })

  it('E16: a replayed analyze pair lands on 复杂拆分 and calls neither analyze nor browse', async () => {
    const bridge = makeBridge({
      initial: { tool: 'analyze', input: { path: 'orders.xlsx' }, result: ok({ source: 'orders.xlsx', sheets: SHEETS }) },
    })
    renderWizard(bridge)
    await screen.findByText('orders.xlsx')

    fireEvent.click(screen.getByRole('button', { name: '拆分依据 · Orders' }))
    fireEvent.click(await screen.findByRole('option', { name: '「Region」列的值' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Notes' }))
    fireEvent.change(screen.getByLabelText('文件名前缀'), { target: { value: 'q1' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    await screen.findByRole('button', { name: '开始拆分' })
    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    await screen.findByText('拆分完成')

    expect(vi.mocked(bridge.analyze)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledWith(Q1_PLAN)
    expect(vi.mocked(bridge.split)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.split)).toHaveBeenCalledWith(Q1_PLAN, 'split/orders/')
  })

  it('E27: 再拆一次 returns to 复杂拆分 with the source strip, choices and prefix kept', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    await walkToDone(bridge)
    fireEvent.click(screen.getByRole('button', { name: '再拆一次' }))
    expect(await screen.findByText('orders.xlsx')).toBeTruthy()
    expect((screen.getByLabelText('文件名前缀') as HTMLInputElement).value).toBe('q1')
    expect(screen.getByRole('button', { name: '拆分依据 · Orders' }).textContent).toContain('「Region」列的值')
    expect(screen.getByRole('checkbox', { name: 'Notes' }).getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('拆分完成')).toBeNull()
  })
})

describe('wizard failure paths (E17 and friends)', () => {
  it('a denied split returns to 输出预览 with the localized error and does not retry', async () => {
    const bridge = makeBridge({ split: () => Promise.resolve(fail('PERMISSION_DENIED', 'tool call denied by user')) })
    renderWizard(bridge)
    await walkToPreview(bridge)
    fireEvent.click(screen.getByRole('button', { name: '开始拆分' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('没有执行拆分的权限')
    expect(screen.getByRole('button', { name: '开始拆分' })).toBeTruthy()
    expect(screen.getByText('q1_orders_East.xlsx')).toBeTruthy()
    expect(vi.mocked(bridge.split)).toHaveBeenCalledTimes(1)
  })

  it('a failed estimate keeps the wizard on 复杂拆分 with the localized error', async () => {
    const bridge = makeBridge({ estimate: () => Promise.resolve(fail('SPLIT_FAILED', 'write failed')) })
    renderWizard(bridge)
    await pickOrders()
    await configureQ1AndPressNext(bridge)
    expect(screen.getByRole('alert').textContent).toContain('写出失败')
    expect(screen.getByRole('button', { name: '下一步' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '开始拆分' })).toBeNull()
    expect(vi.mocked(bridge.estimate)).toHaveBeenCalledTimes(1)
  })
})

describe('wizard startup', () => {
  it('an initial pair that is not analyze starts empty on 选择文件 and makes no call', () => {
    const bridge = makeBridge({
      initial: { tool: 'split', input: { plan: Q1_PLAN }, result: ok({ outputDir: 'split/orders/', fileCount: 3, files: [] }) },
    })
    renderWizard(bridge)
    expect(screen.getByRole('button', { name: 'Excel 文件' })).toBeTruthy()
    expect(vi.mocked(bridge.analyze)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
  })

  it('without an initial pair the field is empty and nothing is called until the picker opens', async () => {
    const bridge = makeBridge()
    renderWizard(bridge)
    const field = screen.getByRole('button', { name: 'Excel 文件' })
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.analyze)).not.toHaveBeenCalled()
    fireEvent.click(field)
    expect(await screen.findByRole('option', { name: /orders\.xlsx/ })).toBeTruthy()
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'workbook' })
    expect(vi.mocked(bridge.browse)).toHaveBeenCalledWith({ kind: 'directory' })
  })

  it('makes no call before the bridge is ready, and none right after ready either', async () => {
    const bridge = makeBridge({ ready: false })
    const readyBridge = makeBridge()
    const { rerender } = render(
      <ExcelBridgeProvider client={bridge}>
        <Wizard />
      </ExcelBridgeProvider>,
    )
    expect(screen.getByRole('status').textContent).toBe('正在连接…')
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
    rerender(
      <ExcelBridgeProvider client={readyBridge}>
        <Wizard />
      </ExcelBridgeProvider>,
    )
    expect(await screen.findByRole('button', { name: 'Excel 文件' })).toBeTruthy()
    expect(vi.mocked(readyBridge.browse)).not.toHaveBeenCalled()
    expect(vi.mocked(bridge.browse)).not.toHaveBeenCalled()
  })
})
