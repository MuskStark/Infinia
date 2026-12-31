/*
 * SubagentModelPicker presentation (specs/web/SPEC.md R169 ②): the pill
 * reads the pinned model's label or the muted 子代理模型, the panel's fixed
 * first entry 跟随默认 names the global role's model (or 使用当前会话模型
 * while the role is unset), a model choice fires onChange immediately, and
 * 跟随默认 fires only while a model is pinned — an already-following session
 * stays silent (E291's no-op discipline). The controlled value and its
 * update live with the caller, so the PATCH flow lives with the hook's test.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { SubagentModelPicker } from './SubagentModelPicker.js'

const PROVIDERS: Provider[] = [
  {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'deepseek',
    presetId: 'deepseek',
    hasApiKey: true,
  },
]

const MODELS: Model[] = [
  { id: 'm-a', providerId: 'p_1', label: 'DeepSeek Chat', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-b', providerId: 'p_1', label: 'DeepSeek Reasoner', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-c', providerId: 'p_1', label: 'DeepSeek Coder', contextWindow: 128000, maxOutput: 16384 },
]

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

function setup(
  value: string | null,
  globalModelId: string | null = null,
  disabled = false,
  autoModelLabel: string | null = null,
): { onChange: ReturnType<typeof vi.fn> } {
  const onChange = vi.fn()
  renderWithHeaderProviders(
    <SubagentModelPicker
      models={MODELS}
      providers={PROVIDERS}
      value={value}
      globalModelId={globalModelId}
      defaultModelId={null}
      autoModelLabel={autoModelLabel}
      disabled={disabled}
      onChange={onChange}
    />,
  )
  return { onChange }
}

const pill = (): HTMLElement => screen.getByRole('button', { name: '子代理模型' })

async function openPanel(): Promise<void> {
  fireEvent.click(pill())
  await screen.findByRole('dialog')
}

describe('SubagentModelPicker (specs/web R169 ②)', () => {
  it('shows the muted 子代理模型 while the session follows (E291)', () => {
    setup(null)
    expect(pill().getAttribute('data-part')).toBe('subagent-model-picker')
    expect(pill().getAttribute('data-value')).toBe('')
    const label = document.querySelector('[data-part="subagent-model-picker-label"]')
    expect(label?.textContent).toBe('子代理模型')
    expect(label?.className).toContain('--text-2')
  })

  it('shows the pinned model label while the session pins one (E291)', () => {
    setup('m-b')
    expect(pill().getAttribute('data-value')).toBe('m-b')
    const label = document.querySelector('[data-part="subagent-model-picker-label"]')
    expect(label?.textContent).toBe('DeepSeek Reasoner')
    expect(label?.className).not.toContain('--text-2')
  })

  it('names the global role model in the follow item while it is set (E291)', async () => {
    setup(null, 'm-b')
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    expect(follow?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe('跟随默认')
    expect(follow?.textContent).toContain('DeepSeek Reasoner')
    // The session follows, so the follow entry is the selected row.
    expect(follow?.querySelector('[role="option"]')?.getAttribute('aria-selected')).toBe('true')
  })

  it('reads 使用当前会话模型 in the follow item while the global role is unset (E291)', async () => {
    setup(null)
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe('跟随默认')
    expect(follow?.textContent).toContain('使用当前会话模型')
    expect(follow?.textContent).not.toContain('DeepSeek')
  })

  it('renders the model list after the fixed follow entry (E291)', async () => {
    setup(null)
    await openPanel()
    for (const id of ['m-a', 'm-b', 'm-c']) {
      expect(document.querySelector(`[data-part="model-picker-option"][data-model-id="${id}"]`)).not.toBeNull()
    }
  })

  it('fires onChange with the chosen model id', async () => {
    const { onChange } = setup('m-a')
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-option"][data-model-id="m-c"]') as HTMLElement)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('m-c')
  })

  it('fires onChange(null) on 跟随默认 while a model is pinned (E291)', async () => {
    const { onChange } = setup('m-c')
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [role="option"]') as HTMLElement)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it('stays silent on 跟随默认 while the session already follows (E291)', async () => {
    const { onChange } = setup(null)
    await openPanel()
    fireEvent.click(document.querySelector('[data-part="model-picker-follow"] [role="option"]') as HTMLElement)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('disables the pill while disabled', () => {
    setup('m-b', null, true)
    expect(pill().getAttribute('disabled')).not.toBeNull()
  })
})

// specs/economy R7 (E9): while economy mode is on and nothing explicit pins
// the subagent model, the follow entry's muted second line names the model
// the automatic step will pick. The caller passes that label in; an unset
// economy keeps 使用当前会话模型.
describe('SubagentModelPicker economy follow row (specs/economy R7, E9)', () => {
  const followTitle = (): string | null =>
    document.querySelector('[data-part="model-picker-follow"] [data-part="model-picker-option-title"]')?.textContent ?? null

  it('reads 经济模式 · 自动：<model> while economy is on and nothing is pinned (E9)', async () => {
    setup(null, null, false, '小模型 X')
    await openPanel()
    expect(followTitle()).toBe('跟随默认')
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('经济模式 · 自动：小模型 X')
    expect(follow?.textContent).not.toContain('使用当前会话模型')
  })

  it('keeps the pinned global role\'s label while the role is set — explicit wins (E9, R4)', async () => {
    setup(null, 'm-b', false, '小模型 X')
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('DeepSeek Reasoner')
    expect(follow?.textContent).not.toContain('经济模式 · 自动')
  })

  it('reads 使用当前会话模型 while economy is off — no auto label is handed in (E9)', async () => {
    setup(null)
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow?.textContent).toContain('使用当前会话模型')
    expect(follow?.textContent).not.toContain('经济模式 · 自动')
  })
})
