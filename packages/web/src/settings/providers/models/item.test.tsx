/*
 * Model list item (specs/web R64, card C7): tests adapted from Cherry Studio
 * ProviderSettings/ModelList/__tests__/ModelListItem.test.tsx (AGPL-3.0)
 * against our row — display name + monospace id, the tag strip (type label,
 * 推理, 上下文 Nk with the muted （默认） suffix), the enable switch bound to
 * the effective `enabled`, and the 编辑 button handing the model to onEdit.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Model } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { ModelListItem } from './item.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const base: Model = {
  id: 'm-a',
  providerId: 'p_1',
  label: 'Model A',
  contextWindow: 32768,
  maxOutput: 4096,
}

describe('ModelListItem (specs/web R64, card C7)', () => {
  it('renders the display name and the monospace model id (R64)', () => {
    render(<ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />)
    const row = document.querySelector('[data-part="provider-model"][data-model="m-a"]') as HTMLElement
    expect(row).toBeTruthy()
    expect(row.textContent).toContain('Model A')
    const id = row.querySelector('[data-part="model-id"]') as HTMLElement
    expect(id.textContent).toBe('m-a')
    expect(id.className).toContain('font-mono')
  })

  it('shows the type label derived from the kind (chat reads as 文本, R64/R63)', () => {
    render(
      <ModelListItem
        model={{ ...base, kind: 'embedding' }}
        reasoning={false}
        enabled
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    expect((document.querySelector('[data-part="model-tag-type"]') as HTMLElement).textContent).toBe('嵌入')
  })

  it('marks reasoning models with the 推理 tag (R64)', () => {
    render(<ModelListItem model={base} reasoning enabled onToggle={() => {}} onEdit={() => {}} />)
    expect((document.querySelector('[data-part="model-tag-reasoning"]') as HTMLElement).textContent).toBe('推理')
  })

  it('formats the context window as Nk and adds （默认） only when flagged (E129)', () => {
    const { rerender } = render(
      <ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />,
    )
    const row = () => document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(row().textContent).toContain('上下文 33k')
    expect(row().querySelector('[data-part="model-context-default"]')).toBeNull()

    rerender(
      <ModelListItem
        model={{ ...base, contextWindow: 128000, contextWindowIsDefault: true }}
        reasoning={false}
        enabled
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    expect(row().textContent).toContain('上下文 128k')
    expect((row().querySelector('[data-part="model-context-default"]') as HTMLElement).textContent).toBe('（默认）')
  })

  it('binds the switch to the effective enabled state (absent = enabled)', () => {
    const onToggle = vi.fn()
    render(<ModelListItem model={base} reasoning={false} enabled onToggle={onToggle} onEdit={() => {}} />)
    const rowSwitch = screen.getByRole('switch', { name: '启用 m-a' })
    expect(rowSwitch.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(rowSwitch)
    expect(onToggle).toHaveBeenCalledWith(false)
  })

  it('opens editing only from the 编辑 button, handing over the model (E131)', () => {
    const onEdit = vi.fn()
    render(<ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={onEdit} />)
    fireEvent.click(screen.getByText('Model A'))
    expect(onEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '编辑 m-a' }))
    expect(onEdit).toHaveBeenCalledWith(base)
  })

  it('disables both controls while the row is pending or the pane lacks an Api', () => {
    const { rerender } = render(
      <ModelListItem model={base} reasoning={false} enabled disabled pending onToggle={() => {}} onEdit={() => {}} />,
    )
    expect((screen.getByRole('switch', { name: '启用 m-a' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '编辑 m-a' }) as HTMLButtonElement).disabled).toBe(true)

    rerender(<ModelListItem model={base} reasoning={false} enabled={false} disabled onToggle={() => {}} onEdit={() => {}} />)
    expect(screen.getByRole('switch', { name: '启用 m-a' }).getAttribute('aria-checked')).toBe('false')
  })

  it('renders no health dot and no 检查 affordance before a check (R69, card C10)', () => {
    render(<ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />)
    const row = document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(row.querySelector('[data-part="model-health-dot"]')).toBeNull()
    expect(row.querySelector('[data-part="model-check"]')).toBeNull()
  })

  it('shows the shared health dot and per-row 检查 affordance after a check (R69/E146)', () => {
    const onCheck = vi.fn()
    const { rerender } = render(
      <ModelListItem
        model={base}
        reasoning={false}
        enabled
        healthStatus="ok"
        onCheck={onCheck}
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    const row = document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(row.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('ok')
    fireEvent.click(screen.getByRole('button', { name: '检查 m-a' }))
    expect(onCheck).toHaveBeenCalledTimes(1)

    rerender(
      <ModelListItem
        model={base}
        reasoning={false}
        enabled
        healthStatus="error"
        onCheck={onCheck}
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    const errorRow = document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(errorRow.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('error')

    rerender(
      <ModelListItem
        model={base}
        reasoning={false}
        enabled
        healthStatus="checking"
        disabled
        onCheck={onCheck}
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    const checkingRow = document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(checkingRow.querySelector('[data-part="model-health-dot"]')?.getAttribute('data-status')).toBe('checking')
    expect((screen.getByRole('button', { name: '检查 m-a' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a custom:true row carries the 自定义 tag; a synced row does not (R70/E150, card C12)', () => {
    const { rerender } = render(
      <ModelListItem model={{ ...base, custom: true }} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />,
    )
    const row = () => document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect((row().querySelector('[data-part="model-tag-custom"]') as HTMLElement).textContent).toBe('自定义')

    rerender(<ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />)
    expect(row().querySelector('[data-part="model-tag-custom"]')).toBeNull()
  })

  it('renders the 移除 action only for custom rows and hands the model to onRemove (R70/E150)', () => {
    const onRemove = vi.fn()
    const { rerender } = render(
      <ModelListItem
        model={{ ...base, custom: true }}
        reasoning={false}
        enabled
        onRemove={onRemove}
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '移除 m-a' }))
    expect(onRemove).toHaveBeenCalledWith({ ...base, custom: true })

    rerender(
      <ModelListItem model={base} reasoning={false} enabled onRemove={onRemove} onToggle={() => {}} onEdit={() => {}} />,
    )
    expect(screen.queryByRole('button', { name: '移除 m-a' })).toBeNull()
  })

  it('the 移除 action disables while the row is pending or the pane lacks an Api (R70)', () => {
    render(
      <ModelListItem
        model={{ ...base, custom: true }}
        reasoning={false}
        enabled
        disabled
        pending
        onRemove={() => {}}
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    expect((screen.getByRole('button', { name: '移除 m-a' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('ModelListItem pricing readouts (specs/web R169 ⑤, E292)', () => {
  it('an api-mode priced row shows the saved price line under the name (numbers as saved, code currency)', () => {
    render(
      <ModelListItem
        model={{ ...base, pricing: { input: 2, output: 8 } }}
        reasoning={false}
        enabled
        pricingCurrency="CNY"
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    const line = document.querySelector('[data-part="model-pricing-line"]') as HTMLElement
    expect(line.textContent).toBe('输入 2 · 输出 8 CNY / 1M')
    expect(document.querySelector('[data-part="model-unpriced"]')).toBeNull()
  })

  it('an api-mode unpriced row shows the 未设价格 warning badge (E292)', () => {
    render(
      <ModelListItem model={base} reasoning={false} enabled pricingCurrency="USD" onToggle={() => {}} onEdit={() => {}} />,
    )
    expect((document.querySelector('[data-part="model-unpriced"]') as HTMLElement).textContent).toBe('未设价格')
    expect(document.querySelector('[data-part="model-pricing-line"]')).toBeNull()
  })

  it('other modes render neither the price line nor the badge (E292 free-mode given)', () => {
    const { rerender } = render(
      <ModelListItem
        model={{ ...base, pricing: { input: 2, output: 8 } }}
        reasoning={false}
        enabled
        onToggle={() => {}}
        onEdit={() => {}}
      />,
    )
    const row = () => document.querySelector('[data-part="provider-model"]') as HTMLElement
    expect(row().querySelector('[data-part="model-pricing-line"]')).toBeNull()
    expect(row().querySelector('[data-part="model-unpriced"]')).toBeNull()

    rerender(
      <ModelListItem model={base} reasoning={false} enabled onToggle={() => {}} onEdit={() => {}} />,
    )
    expect(row().querySelector('[data-part="model-pricing-line"]')).toBeNull()
    expect(row().querySelector('[data-part="model-unpriced"]')).toBeNull()
  })
})
