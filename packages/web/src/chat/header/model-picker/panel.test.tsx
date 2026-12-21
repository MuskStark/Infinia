/*
 * ModelPicker panel acceptance (card U-E): the searchable panel groups the
 * models by provider under 28px sticky headers in provider order, renders
 * 36px rows with the 24px provider avatar, the model name, the muted
 * `| provider` label and the provable capability pills (9px, --bg-muted),
 * filters rows case-insensitively across groups while typing and hides
 * groups without a match behind the muted no-match line, styles the current
 * model's row with the accent-soft ground + 3px accent bar (no radio role
 * anywhere), marks the settings' default model with the 默认 pill, and
 * heads the panel with the follow-default block only while a default model
 * is configured. Measurements after Cherry ModelSelector / ModelSelectorRow.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { installMenuDomStubs } from '../harness.js'
import { ModelPicker } from '../ModelPicker.js'

const PROVIDERS: Provider[] = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
  { id: 'p_anthropic', providerType: 'anthropic', name: 'Anthropic', hasApiKey: true },
]

/** The OpenAI provider carrying the R64 reasoning facts for gpt-5. */
const TAGGED_PROVIDERS: Provider[] = [
  {
    id: 'p_openai',
    providerType: 'openai-compatible',
    name: 'OpenAI',
    hasApiKey: true,
    presetId: 'openai',
    effectiveModels: { 'gpt-5': { contextWindow: 128000, maxOutput: 16384, reasoning: true } },
  },
  { id: 'p_gemini', providerType: 'gemini', name: 'Gemini', hasApiKey: true },
]

const MODELS: Model[] = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'o4-mini', providerId: 'p_openai', label: 'o4-mini', contextWindow: 128000, maxOutput: 16384 },
  { id: 'claude-opus', providerId: 'p_anthropic', label: 'Claude Opus', contextWindow: 200000, maxOutput: 32000 },
  { id: 'claude-sonnet', providerId: 'p_anthropic', label: 'Claude Sonnet', contextWindow: 200000, maxOutput: 32000 },
]

/** One model with a provable image kind (the R48 kind chain). */
const TAGGED_MODELS: Model[] = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'image-gen', providerId: 'p_gemini', label: 'Image Gen', contextWindow: 8000, maxOutput: 0, kind: 'image' },
]

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

interface RenderOptions {
  value: string | null
  defaultModelId?: string | null
  models?: Model[]
  providers?: Provider[]
}

async function setupPanel({
  value,
  defaultModelId = null,
  models = MODELS,
  providers = PROVIDERS,
}: RenderOptions): Promise<{ onChange: ReturnType<typeof vi.fn> }> {
  const onChange = vi.fn()
  render(
    <ModelPicker defaultModelId={defaultModelId} models={models} providers={providers} value={value} onChange={onChange} />,
  )
  fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
  await screen.findByRole('dialog')
  return { onChange }
}

/** The panel row of one model (null when the panel hides it). */
function rowOf(modelId: string): HTMLElement | null {
  return document.querySelector(`[data-part="model-picker-option"][data-model-id="${modelId}"]`)
}

/** The panel's search field. */
function searchField(): HTMLElement {
  return document.querySelector('[data-part="model-picker-search"]') as HTMLInputElement
}

describe('ModelPicker panel content (card U-E)', () => {
  it('groups the models by provider, in provider order, under 28px sticky headers', async () => {
    await setupPanel({ value: 'claude-opus' })
    const groups = document.querySelectorAll('[data-part="model-picker-group"]')
    expect(groups).toHaveLength(2)
    expect(groups[0]?.getAttribute('data-provider')).toBe('p_openai')
    expect(groups[1]?.getAttribute('data-provider')).toBe('p_anthropic')
    // Cherry group header (ModelSelector.tsx:938): h-7 / px-4 / 11px muted.
    const header = groups[0]?.querySelector('[data-part="model-picker-group-header"]')
    expect(header?.className).toContain('h-7')
    expect(header?.className).toContain('sticky')
    expect(header?.className).toContain('px-4')
    expect(header?.className).toContain('text-[11px]')
    expect(header?.className).toContain('text-[color:var(--text-2)]')
    expect(header?.textContent).toBe('OpenAI')
    // The group holds its models (the current one no longer moves out).
    expect(groups[1]?.textContent).toContain('Claude Opus')
    expect(groups[1]?.textContent).toContain('Claude Sonnet')
  })

  it('renders 36px rows with a 24px avatar, the model name, `| provider` and the provable tags', async () => {
    await setupPanel({ value: 'gpt-5', models: TAGGED_MODELS, providers: TAGGED_PROVIDERS })
    const row = rowOf('gpt-5')
    expect(row?.className).toContain('h-[36px]')
    expect(row?.className).toContain('rounded-[10px]')
    expect(row?.className).toContain('px-2')
    expect(row?.className).toContain('text-left')
    // The leading avatar is the 24px provider brand glyph.
    const avatar = row?.querySelector('[data-provider-icon="openai"]')
    expect(avatar?.className).toContain('h-6')
    expect(avatar?.className).toContain('w-6')
    expect(row?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe('GPT-5')
    expect(row?.textContent).toContain('| OpenAI')
    // Reasoning comes from the provider facts; image from the model kind.
    const reasoningTag = row?.querySelector('[data-part="model-picker-tag"][data-tag="reasoning"]')
    expect(reasoningTag?.textContent).toBe('推理')
    expect(reasoningTag?.className).toContain('bg-[color:var(--bg-muted)]')
    expect(reasoningTag?.className).toContain('text-[9px]')
    expect(rowOf('image-gen')?.querySelector('[data-part="model-picker-tag"][data-tag="image"]')).not.toBeNull()
    // A model with no provable facts carries no tag at all.
    expect(rowOf('gpt-5')?.querySelectorAll('[data-part="model-picker-tag"]')).toHaveLength(1)
  })

  it('filters rows case-insensitively across groups and hides groups without a match', async () => {
    await setupPanel({ value: 'claude-opus', defaultModelId: 'gpt-5' })
    fireEvent.change(searchField(), { target: { value: 'CLAUDE' } })
    // The OpenAI group disappears whole; the Anthropic rows remain.
    expect(document.querySelector('[data-part="model-picker-group"][data-provider="p_openai"]')).toBeNull()
    expect(rowOf('claude-sonnet')).not.toBeNull()
    // The follow-default row matches on the followed model's name too.
    fireEvent.change(searchField(), { target: { value: 'gpt' } })
    expect(document.querySelector('[data-part="model-picker-follow"]')).not.toBeNull()
    expect(rowOf('claude-sonnet')).toBeNull()
  })

  it('shows the muted no-match line when nothing matches, in place of the list', async () => {
    await setupPanel({ value: 'gpt-5', defaultModelId: 'gpt-5' })
    fireEvent.change(searchField(), { target: { value: 'zzz-nothing' } })
    expect(screen.getByText('无匹配的模型')).toBeTruthy()
    expect(document.querySelector('[data-part="model-picker-option"]')).toBeNull()
    expect(document.querySelector('[data-part="model-picker-group"]')).toBeNull()
  })

  it('marks the selected model with the accent ground and bar, and no radio role remains', async () => {
    await setupPanel({ value: 'claude-opus' })
    const row = rowOf('claude-opus')
    expect(row?.getAttribute('aria-selected')).toBe('true')
    expect(row?.className).toContain('bg-[color:var(--accent-soft)]')
    const bar = row?.querySelector('span[aria-hidden="true"]')
    expect(bar?.className).toContain('w-[3px]')
    expect(bar?.className).toContain('bg-[color:var(--accent)]')
    expect(row?.querySelector('[data-part="model-picker-option-title"]')?.className).toContain(
      'text-[color:var(--accent)]',
    )
    expect(rowOf('gpt-5')?.getAttribute('aria-selected')).toBe('false')
    // The old radio menu is gone whole.
    expect(screen.queryByRole('menuitemradio')).toBeNull()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('marks the settings default model with the 默认 pill inside its group', async () => {
    await setupPanel({ value: 'claude-opus', defaultModelId: 'gpt-5' })
    const marker = document.querySelector(
      '[data-part="model-picker-group"][data-provider="p_openai"] [data-part="picker-marker"]',
    )
    expect(marker?.getAttribute('data-kind')).toBe('默认')
    expect(marker?.textContent).toBe('默认')
    expect(marker?.closest('[data-part="model-picker-option"]')?.getAttribute('data-model-id')).toBe('gpt-5')
  })

  it('heads the panel with the follow-default block only while a default model is configured', async () => {
    await setupPanel({ value: null, defaultModelId: 'gpt-5' })
    const followRow = document.querySelector(
      '[data-part="model-picker-follow"] [data-part="model-picker-option"]',
    )
    expect(followRow?.getAttribute('aria-selected')).toBe('true')
    // The label plus the followed model's name in the muted slot. Card W-H
    // (specs/web R167): the title names the followed model now.
    expect(followRow?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe('跟随默认（GPT-5）')
    expect(followRow?.textContent).toContain('GPT-5')

    cleanup()
    await setupPanel({ value: 'gpt-5', defaultModelId: null })
    expect(document.querySelector('[data-part="model-picker-follow"]')).toBeNull()
  })

  it('shows the no-match line instead of groups when the catalog is empty', async () => {
    await setupPanel({ value: null, models: [], providers: [] })
    expect(screen.getByText('无匹配的模型')).toBeTruthy()
    expect(document.querySelector('[data-part="model-picker-group"]')).toBeNull()
  })

  it('falls back to the i18n default-provider label when a provider name is missing or empty', async () => {
    await setupPanel({
      value: null,
      models: [{ id: 'seed', providerId: 'p_seed', label: 'Seed Model', contextWindow: 128000, maxOutput: 16384 }],
      providers: [{ id: 'p_seed', providerType: 'openai-compatible', name: '', hasApiKey: true }],
    })
    const group = document.querySelector('[data-part="model-picker-group"][data-provider="p_seed"]')
    expect(group?.querySelector('[data-part="model-picker-group-header"]')?.textContent).toBe('默认提供商')
    expect(group?.textContent).toContain('Seed Model')
  })
})
