/*
 * Model list body (specs/web R63/R65, card C7): tests adapted from Cherry
 * Studio ProviderSettings/ModelList/__tests__/ProviderModelList.test.tsx /
 * ModelListSections wiring (AGPL-3.0) — the header row (count + filter tabs),
 * the empty state, group sections in derived order, and the toggle seams
 * (single model / whole group).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { ModelList } from './list.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const model = (id: string, overrides: Partial<Model> = {}): Model => ({
  id,
  providerId: 'p_1',
  label: id.toUpperCase(),
  contextWindow: 8192,
  maxOutput: 4096,
  ...overrides,
})

const provider: Provider = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  hasApiKey: true,
}

const models = [
  model('m-a', { kind: 'chat' }),
  model('m-b', { kind: 'embedding' }),
]

describe('ModelList (specs/web R63/R65, card C7)', () => {
  it('renders the filter tabs while the pane筛选 toggle is open; the count line is gone (E124, R78 card U3)', () => {
    render(<ModelList provider={provider} models={models} filterOpen onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />)
    // The R78 revision removed the count line from the header block.
    expect(document.querySelector('[data-part="model-list-count"]')).toBeNull()
    expect(screen.getByRole('tab', { name: '全部 2' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: '嵌入 1' })).toBeTruthy()
  })

  it('hides the filter tabs while the pane筛选 toggle is closed (R78 card U3)', () => {
    render(<ModelList provider={provider} models={models} filterOpen={false} onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(document.querySelector('[data-part="provider-models"]')).not.toBeNull()
  })

  it('renders the compact empty state with the stored-key hint and 同步默认模型 (E130, R78 card U3)', () => {
    const onSyncModels = vi.fn()
    render(
      <ModelList
        provider={provider}
        models={[]}
        hasApiKey
        onSyncModels={onSyncModels}
        onToggleModel={() => {}}
        onToggleGroup={() => {}}
        onEditModel={() => {}}
      />,
    )
    const empty = document.querySelector('[data-part="provider-models-empty"]') as HTMLElement
    expect(empty.textContent).toContain('请选择模型')
    expect(empty.textContent).toContain('API 密钥已保存，请点击第一个模型以完成配置。')
    const sync = screen.getByRole('button', { name: '同步默认模型' })
    fireEvent.click(sync)
    expect(onSyncModels).toHaveBeenCalledTimes(1)
  })

  it('renders the no-key hint without the sync button when no key is stored (R78 card U3)', () => {
    render(<ModelList provider={provider} models={[]} hasApiKey={false} onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />)
    const empty = document.querySelector('[data-part="provider-models-empty"]') as HTMLElement
    expect(empty.textContent).toContain('还没有模型，点击「同步模型」获取')
    expect(screen.queryByRole('button', { name: '同步默认模型' })).toBeNull()
  })

  it('filters by kind and shows 无结果 when a filter empties the list (E124)', () => {
    render(<ModelList provider={provider} models={models} onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />)
    // Radix TabsTrigger selects on mousedown.
    fireEvent.mouseDown(screen.getByRole('tab', { name: '重排序 0' }))
    expect(document.querySelector('[data-part="provider-model"]')).toBeNull()
    expect(screen.getByText('无结果')).toBeTruthy()
    fireEvent.mouseDown(screen.getByRole('tab', { name: '全部 2' }))
    expect(document.querySelectorAll('[data-part="provider-model"]')).toHaveLength(2)
  })

  it('renders sections in group order with rows keyed by model (E123)', () => {
    const grouped = [
      model('openai/gpt-4o', { kind: 'chat' }),
      model('deepseek-r2', { kind: 'chat' }),
      model('qwen3', { kind: 'chat' }),
    ]
    render(<ModelList provider={provider} models={grouped} onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />)
    const groups = Array.from(document.querySelectorAll('[data-part="model-group"]'))
    expect(groups.map((g) => g.getAttribute('data-group'))).toEqual(['deepseek', 'openai', '__ungrouped__'])
    const rows = Array.from(document.querySelectorAll('[data-part="provider-model"]'))
    expect(rows.map((r) => r.getAttribute('data-model'))).toEqual(['deepseek-r2', 'openai/gpt-4o', 'qwen3'])
  })

  it('hides collapsed groups and re-renders rows when a group expands (E125)', () => {
    render(
      <ModelList provider={provider} models={[model('alpha'), model('beta')]} onToggleModel={() => {}} onToggleGroup={() => {}} onEditModel={() => {}} />,
    )
    const header = screen.getByRole('button', { name: /其他/ })
    fireEvent.click(header)
    expect(document.querySelectorAll('[data-part="provider-model"]')).toHaveLength(0)
    fireEvent.click(header)
    expect(document.querySelectorAll('[data-part="provider-model"]')).toHaveLength(2)
  })

  it('routes a row switch to onToggleModel and a group switch to onToggleGroup (E126/E127)', () => {
    const onToggleModel = vi.fn()
    const onToggleGroup = vi.fn()
    render(
      <ModelList
        provider={provider}
        models={[model('alpha'), model('beta', { enabled: false })]}
        onToggleModel={onToggleModel}
        onToggleGroup={onToggleGroup}
        onEditModel={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('switch', { name: '启用 alpha' }))
    expect(onToggleModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'alpha' }), false)
    fireEvent.click(screen.getByRole('switch', { name: '整组启用' }))
    expect(onToggleGroup).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'alpha' }), expect.objectContaining({ id: 'beta' })]), true)
  })
})
