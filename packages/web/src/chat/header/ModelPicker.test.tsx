/*
 * ModelPicker acceptance (card F2.12): the dropdown groups models by
 * provider under the provider name, marks the settings' default model,
 * pins the current selection above the groups, reads 跟随默认 while the
 * session follows the default model, and reports picks through onChange.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { installMenuDomStubs } from './harness.js'
import { ModelPicker } from './ModelPicker.js'

const PROVIDERS: Provider[] = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
  { id: 'p_anthropic', providerType: 'anthropic', name: 'Anthropic', hasApiKey: true },
]

const MODELS: Model[] = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'o4-mini', providerId: 'p_openai', label: 'o4-mini', contextWindow: 128000, maxOutput: 16384 },
  { id: 'claude-opus', providerId: 'p_anthropic', label: 'Claude Opus', contextWindow: 200000, maxOutput: 32000 },
  { id: 'claude-sonnet', providerId: 'p_anthropic', label: 'Claude Sonnet', contextWindow: 200000, maxOutput: 32000 },
]

/** The group container holding the provider label and its model rows. */
function groupOf(providerId: string): HTMLElement {
  const label = document.querySelector(`[data-part="model-picker-group"][data-provider="${providerId}"]`)
  const group = label?.parentElement
  if (group === null || group === undefined) throw new Error(`no group for ${providerId}`)
  return group
}

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

interface RenderOptions {
  value: string | null
  defaultModelId?: string | null
}

function setup({ value, defaultModelId = null }: RenderOptions): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  render(
    <ModelPicker
      defaultModelId={defaultModelId}
      models={MODELS}
      providers={PROVIDERS}
      value={value}
      onChange={onChange}
    />,
  )
  return { onChange }
}

/** Opens the model menu; menu content renders in a portal afterwards. */
async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '选择模型' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('ModelPicker', () => {
  it('groups the models by provider under the provider name', async () => {
    setup({ value: 'claude-opus' })
    await openMenu()
    expect(groupOf('p_openai').textContent).toContain('OpenAI')
    expect(groupOf('p_openai').textContent).toContain('GPT-5')
    expect(groupOf('p_openai').textContent).toContain('o4-mini')
    expect(groupOf('p_anthropic').textContent).toContain('Anthropic')
    expect(groupOf('p_anthropic').textContent).toContain('Claude Sonnet')
  })

  it('marks the default model inside its group', async () => {
    setup({ value: 'claude-opus', defaultModelId: 'gpt-5' })
    await openMenu()
    const marker = groupOf('p_openai').querySelector('[data-part="picker-marker"][data-kind="默认"]')
    expect(marker?.textContent).toBe('默认')
    const row = marker?.closest('[data-model-id]')
    expect(row?.getAttribute('data-model-id')).toBe('gpt-5')
  })

  it('pins the current selection above every group and out of its group', async () => {
    setup({ value: 'claude-opus', defaultModelId: 'gpt-5' })
    await openMenu()
    const pinned = document.querySelector('[data-part="model-picker-current"]')
    expect(pinned?.textContent).toContain('Claude Opus')
    const firstGroup = groupOf('p_openai')
    expect(pinned === null ? 0 : pinned.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The pinned model is moved, not duplicated: its group no longer lists it.
    const anthropicGroup = groupOf('p_anthropic')
    expect(anthropicGroup.querySelector('[data-model-id="claude-opus"]')).toBeNull()
  })

  it('reports a pick through onChange with the model id', async () => {
    const { onChange } = setup({ value: 'claude-opus' })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Claude Sonnet' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('claude-sonnet')
  })

  it('shows 跟随默认 in the pill and pins it while value is null', async () => {
    setup({ value: null, defaultModelId: 'gpt-5' })
    expect(screen.getByText('跟随默认（GPT-5）')).toBeTruthy()
    await openMenu()
    const pinned = document.querySelector('[data-part="model-picker-current"]')
    expect(pinned?.textContent).toContain('跟随默认（GPT-5）')
    // The default model keeps its marker inside the group while following it.
    expect(groupOf('p_openai').querySelector('[data-kind="默认"]')).not.toBeNull()
  })

  it('offers an empty-state row instead of groups when no model exists', async () => {
    render(
      <ModelPicker defaultModelId={null} models={[]} providers={[]} value={null} onChange={() => {}} />,
    )
    await openMenu()
    expect(screen.getByRole('menuitem', { name: '暂无可用模型' }).getAttribute('data-disabled')).not.toBeNull()
    expect(document.querySelector('[data-part="model-picker-group"]')).toBeNull()
  })

  it('falls back to the i18n default-provider label when a provider name is missing or empty', async () => {
    render(
      <ModelPicker
        defaultModelId={null}
        models={[{ id: 'seed', providerId: 'p_seed', label: 'Seed Model', contextWindow: 128000, maxOutput: 16384 }]}
        providers={[{ id: 'p_seed', providerType: 'openai-compatible', name: '', hasApiKey: true }]}
        value={null}
        onChange={() => {}}
      />,
    )
    await openMenu()
    expect(groupOf('p_seed').textContent).toContain('默认提供商')
    expect(groupOf('p_seed').textContent).toContain('Seed Model')
  })
})
