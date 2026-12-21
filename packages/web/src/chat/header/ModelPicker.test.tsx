/*
 * ModelPicker acceptance (card F2.12 → card U-E): the trigger pill keeps the
 * card U-B anatomy (20px provider avatar, `model | provider` label), and the
 * old radio dropdown is Cherry's searchable panel now — it opens on click
 * with the focus already in the search field, closes on Escape / outside
 * pointerdown / selection, reports picks through onChange, moves its
 * highlight with the arrow keys and picks with Enter, keeps the follow-default
 * row out of the panel while no default model is configured, and the footer
 * row opens the providers settings page. The panel's own content contract
 * (groups, tags, selected styling) lives in model-picker/panel.test.tsx.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { installMenuDomStubs } from './harness.js'
import { ModelPicker } from './ModelPicker.js'

const PROVIDERS: Provider[] = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
  { id: 'p_anthropic', providerType: 'anthropic', name: 'Anthropic', hasApiKey: true },
]

/** Card U-B: the same stack with the OpenAI preset wired (brand avatar). */
const PROVIDERS_WITH_PRESET: Provider[] = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true, presetId: 'openai' },
  { id: 'p_anthropic', providerType: 'anthropic', name: 'Anthropic', hasApiKey: true },
]

const MODELS: Model[] = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'o4-mini', providerId: 'p_openai', label: 'o4-mini', contextWindow: 128000, maxOutput: 16384 },
  { id: 'claude-opus', providerId: 'p_anthropic', label: 'Claude Opus', contextWindow: 200000, maxOutput: 32000 },
  { id: 'claude-sonnet', providerId: 'p_anthropic', label: 'Claude Sonnet', contextWindow: 200000, maxOutput: 32000 },
]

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

/** Opens the panel; the popover content renders in a portal afterwards. */
async function openPanel(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
  await screen.findByRole('dialog')
}

/** The panel's search field. */
function searchField(): HTMLInputElement {
  return document.querySelector('[data-part="model-picker-search"]') as HTMLInputElement
}

/** The panel row of one model (null when the panel hides it). */
function rowOf(modelId: string): HTMLElement | null {
  return document.querySelector(`[data-part="model-picker-option"][data-model-id="${modelId}"]`)
}

describe('ModelPicker trigger (card U-B anatomy kept)', () => {
  // Card U-B (2026-12-14, Cherry SelectedModelsTrigger): the header pill
  // leads with the model's 20px provider avatar and reads `model | provider`,
  // truncated at 208px with the full label as its title.
  it('shows the provider avatar and the `model | provider` label in the pill (card U-B)', () => {
    render(
      <ModelPicker
        defaultModelId={null}
        models={MODELS}
        providers={PROVIDERS_WITH_PRESET}
        value="gpt-5"
        onChange={() => {}}
      />,
    )
    const label = document.querySelector('[data-part="model-picker-label"]')
    expect(label?.textContent).toBe('GPT-5 | OpenAI')
    expect(label?.getAttribute('title')).toBe('GPT-5 | OpenAI')
    expect(label?.className).toContain('max-w-[208px]')
    expect(label?.className).toContain('truncate')
    // The generic chip glyph is replaced by the provider avatar (20px).
    expect(document.querySelector('[data-provider-icon="openai"]')).not.toBeNull()
  })

  it('keeps the 跟随默认 wording and gains the followed model\'s avatar (card U-B)', () => {
    render(
      <ModelPicker
        defaultModelId="gpt-5"
        models={MODELS}
        providers={PROVIDERS_WITH_PRESET}
        value={null}
        onChange={() => {}}
      />,
    )
    expect(screen.getByText('跟随默认（GPT-5）')).toBeTruthy()
    expect(document.querySelector('[data-provider-icon="openai"]')).not.toBeNull()
  })

  it('falls back to the letter avatar when the provider has no preset (card U-B)', () => {
    render(<ModelPicker defaultModelId={null} models={MODELS} providers={PROVIDERS} value="claude-opus" onChange={() => {}} />)
    expect(screen.getByText('Claude Opus | Anthropic')).toBeTruthy()
    // The 20px letter avatar names the provider (no preset icon to resolve).
    const avatar = document.querySelector('[data-slot="model-picker"] [role="img"]')
    expect(avatar?.getAttribute('aria-label')).toBe('Anthropic')
  })

  it('sizes the pill as a 28px Cherry entry with a medium foreground label (card U-B)', () => {
    setup({ value: 'gpt-5' })
    const pill = screen.getByRole('button', { name: '选择模型' })
    expect(pill.className).toContain('h-[28px]')
    expect(pill.className).toContain('px-1.5')
    expect(pill.className).toContain('font-medium')
    expect(pill.className).toContain('text-[color:var(--text)]')
    // The chevron rides one muted step below the label.
    expect(pill.querySelector('[class*="--text-2"]')).not.toBeNull()
  })
})

describe('ModelPicker panel (card U-E)', () => {
  it('opens on click, moves the focus to the search field and flips the dialog trigger aria', async () => {
    setup({ value: 'gpt-5' })
    const trigger = screen.getByRole('button', { name: '选择模型' })
    // Card U-E: the trigger announces a dialog, not a menu.
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await openPanel()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(searchField())
  })

  it('closes on Escape and returns the transient state', async () => {
    setup({ value: 'gpt-5' })
    await openPanel()
    fireEvent.change(searchField(), { target: { value: 'claude' } })
    fireEvent.keyDown(searchField(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Reopening starts clean: no stale query, highlight on the selected row.
    await openPanel()
    expect(searchField().value).toBe('')
    expect(rowOf('gpt-5')?.getAttribute('data-active')).toBe('true')
  })

  it('closes on an outside pointerdown', async () => {
    setup({ value: 'gpt-5' })
    await openPanel()
    // The modal layer defers the outside dismissal to the paired click —
    // exactly the pointerdown→click sequence a real outside press produces.
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('reports a pick through onChange with the model id and closes', async () => {
    const { onChange } = setup({ value: 'claude-opus' })
    await openPanel()
    fireEvent.click(rowOf('claude-sonnet') as HTMLElement)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('claude-sonnet')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('moves the highlight with ArrowDown and picks with Enter without leaving the field', async () => {
    const { onChange } = setup({ value: 'gpt-5' })
    await openPanel()
    // The panel opens on the selected row; ArrowDown reaches the next one.
    fireEvent.keyDown(searchField(), { key: 'ArrowDown' })
    expect(rowOf('o4-mini')?.getAttribute('data-active')).toBe('true')
    expect(rowOf('gpt-5')?.getAttribute('data-active')).toBeNull()
    expect(searchField().getAttribute('aria-activedescendant')).toBe(rowOf('o4-mini')?.id)
    // The highlight moves while the focus stays in the search field.
    expect(document.activeElement).toBe(searchField())
    fireEvent.keyDown(searchField(), { key: 'Enter' })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('o4-mini')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the follow-default row out of the panel while no default model is configured', async () => {
    setup({ value: null, defaultModelId: null })
    await openPanel()
    expect(document.querySelector('[data-part="model-picker-follow"]')).toBeNull()
    // Every model row still answers, and picking one works as usual.
    fireEvent.click(rowOf('gpt-5') as HTMLElement)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the follow-default row heads the panel and is selected while following', async () => {
    const { onChange } = setup({ value: null, defaultModelId: 'gpt-5' })
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    // First row of the panel, before the provider groups.
    const firstGroup = document.querySelector('[data-part="model-picker-group"]')
    expect(
      follow === null || firstGroup === null
        ? 0
        : follow.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(follow?.querySelector('[data-part="model-picker-option"]')?.getAttribute('aria-selected')).toBe('true')
    // Selecting it while already following is a no-op that closes the panel.
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  // Card V-F (audit's 10th known gap): the follow row now expresses following
  // — clicking it fires `onChange(null)` ("follow the default / clear the
  // override") instead of pinning the default model's id.
  it('choosing the follow-default row fires onChange(null) while a model is pinned', async () => {
    const { onChange } = setup({ value: 'claude-opus', defaultModelId: 'gpt-5' })
    await openPanel()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    expect(follow?.querySelector('[data-part="model-picker-option"]')?.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(null)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('the footer row opens the providers settings page', async () => {
    const rootRoute = createRootRoute({ component: () => <Outlet /> })
    const homeRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/',
      component: () => (
        <ModelPicker defaultModelId="gpt-5" models={MODELS} providers={PROVIDERS} value="gpt-5" onChange={() => {}} />
      ),
    })
    const settingsRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/settings/$section',
      component: () => <p data-part="providers-settings-landed">providers settings</p>,
    })
    rootRoute.addChildren([homeRoute, settingsRoute])
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByRole('button', { name: '选择模型' }))
    fireEvent.click(await screen.findByRole('button', { name: '配置自定义模型…' }))
    expect(await screen.findByText('providers settings')).toBeTruthy()
  })
})

// Card W-H (specs/web R167): the follow-default display — the follow row's
// title names the followed model, the field variant's trigger shows the
// follow wording while `value` is null and a default exists, and the
// unsetLabel override keeps its precedence (ChatSettingsPage's 未设置 row).
describe('ModelPicker follow-default display (specs/web R167, card W-H)', () => {
  it("the session picker's follow row title names the followed model; the pill already does (R167 ③)", async () => {
    const { onChange } = setup({ value: null, defaultModelId: 'gpt-5' })
    // The pill wording is existing behaviour (card U-B), pinned again here.
    expect(screen.getByText('跟随默认（GPT-5）')).toBeTruthy()
    await openPanel()
    const followOption = document.querySelector(
      '[data-part="model-picker-follow"] [data-part="model-picker-option"]',
    )
    expect(followOption?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe(
      '跟随默认（GPT-5）',
    )
    // The muted second slot keeps the followed model's name (Cherry-faithful
    // redundancy in the panel).
    expect(followOption?.textContent).toContain('GPT-5')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('the field trigger shows the followLabel while value is null and a default exists (E290 ①)', async () => {
    render(
      <ModelPicker
        defaultModelId="gpt-5"
        models={MODELS}
        providers={PROVIDERS}
        value={null}
        variant="field"
        placeholder="请选择模型"
        followLabel="跟随默认（GPT-5）"
        onChange={() => {}}
      />,
    )
    const trigger = screen.getByRole('button', { name: '选择模型' })
    expect(trigger.querySelector('[data-part="model-picker-label"]')?.textContent).toBe('跟随默认（GPT-5）')
    fireEvent.click(trigger)
    await screen.findByRole('dialog')
    expect(
      document.querySelector('[data-part="model-picker-follow"] [data-part="model-picker-option-title"]')
        ?.textContent,
    ).toBe('跟随默认（GPT-5）')
  })

  it('the field trigger derives the follow wording without the prop and keeps the placeholder when no default exists (E290 ③)', () => {
    render(
      <ModelPicker
        defaultModelId="gpt-5"
        models={MODELS}
        providers={PROVIDERS}
        value={null}
        variant="field"
        placeholder="请选择模型"
        onChange={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('跟随默认（GPT-5）')
    cleanup()
    // No default model — the placeholder returns even with a followLabel.
    render(
      <ModelPicker
        defaultModelId={null}
        models={MODELS}
        providers={PROVIDERS}
        value={null}
        variant="field"
        placeholder="请选择模型"
        followLabel="跟随默认（GPT-5）"
        onChange={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('请选择模型')
  })

  // E290 ②: on the settings page the follow row is the save action — it
  // writes the role as null through the whole-group PATCH even when the role
  // already follows. The pill variant keeps its no-op (pinned above).
  it('the field variant fires onChange(null) from the follow row even while already following (E290 ②)', async () => {
    const onChange = vi.fn()
    render(
      <ModelPicker
        defaultModelId="gpt-5"
        models={MODELS}
        providers={PROVIDERS}
        value={null}
        variant="field"
        placeholder="请选择模型"
        followLabel="跟随默认（GPT-5）"
        onChange={onChange}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    await screen.findByRole('dialog')
    fireEvent.click(
      document.querySelector('[data-part="model-picker-follow"] [data-part="model-picker-option"]') as HTMLElement,
    )
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(null)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('unsetLabel keeps precedence over the derived follow wording (ChatSettingsPage 未设置 path)', () => {
    render(
      <ModelPicker
        defaultModelId="gpt-5"
        models={MODELS}
        providers={PROVIDERS}
        value={null}
        unsetLabel="未设置"
        onChange={() => {}}
      />,
    )
    expect(screen.getByText('未设置')).toBeTruthy()
  })
})
