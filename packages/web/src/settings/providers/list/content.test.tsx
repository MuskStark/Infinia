/*
 * Provider list column component (specs/web/SPEC.md R45–R49, card C1;
 * R74/R75 revisions, card U3): search (name + model haystack + the catalogue
 * placeholder haystack), the filter menu, the enabled-first partition,
 * preset-instance grouping, the catalogue placeholder rows and row
 * selection/scroll. Behavioural cases adapted from Cherry Studio
 * `ProviderListContent.test.tsx` and `ProviderListGroup.test.tsx`
 * (AGPL-3.0; see third_party/port-manifest.json) — the drag-reorder cases
 * were dropped (no reorder in this card).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ModelList, Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { installMenuDomStubs } from '../../../chat/header/harness.js'
import { ApiProvider } from '../../../chat/session/api.js'
import { initI18n } from '../../../i18n/index.js'
import { createFakeApi, jsonResponse } from '../../../test/chatHarness.js'
import { CATALOG_PRESET_ORDER } from './placeholders.js'
import { ProviderListColumn } from './provider-list.js'

// Card C2 wired the row actions into the column, which now needs the
// dialog/toast hosts (the delete confirm and the failure toasts).
const noop = (): void => {}

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const MODELS: ModelList = {
  items: [
    { id: 'flux-pro', providerId: 'p_a', label: 'Flux Pro', contextWindow: 8192, maxOutput: 4096 },
    { id: 'gpt-5', providerId: 'p_c', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  ],
  nextCursor: null,
}

function provider(
  id: string,
  name: string,
  opts: { presetId?: string | null; enabled?: boolean } = {},
): Provider {
  return {
    id,
    name,
    providerType: 'openai-compatible',
    hasApiKey: true,
    presetId: opts.presetId ?? null,
    enabled: opts.enabled,
  }
}

/** Renders the column against a fake Api that only answers GET /models. */
function renderColumn(
  providers: Provider[],
  options: { selectedProviderId?: string | null; onSelect?: (providerId: string) => void } = {},
): { rerender: (providers: Provider[], selectedProviderId?: string | null) => void } {
  const { api } = createFakeApi((request) => {
    if (request.url.pathname === '/api/v1/models') return jsonResponse(200, MODELS)
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const queryClient = new QueryClient()
  const selectedProviderId = options.selectedProviderId ?? null
  const onSelect = options.onSelect ?? ((): void => {})
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <ApiProvider api={api}>
            <ProviderListColumn
              providers={providers}
              api={api}
              selectedProviderId={selectedProviderId}
              onSelect={onSelect}
              onCreated={noop}
              onDeleted={noop}
            />
          </ApiProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return {
    rerender(nextProviders: Provider[], nextSelected: string | null = selectedProviderId) {
      view.rerender(
        <QueryClientProvider client={queryClient}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <ApiProvider api={api}>
                <ProviderListColumn
                  providers={nextProviders}
                  api={api}
                  selectedProviderId={nextSelected}
                  onSelect={onSelect}
                  onCreated={noop}
                  onDeleted={noop}
                />
              </ApiProvider>
            </DialogHost>
          </ToastHost>
        </QueryClientProvider>,
      )
    },
  }
}

/** Visible row ids in display order — provider ids, `preset:<id>` placeholders (R74). */
const rowIds = (): string[] =>
  [...document.querySelectorAll('[data-part="provider-row"]')].map(
    (row) => row.getAttribute('data-provider-id') ?? (row.getAttribute('data-preset-placeholder') !== null ? `preset:${row.getAttribute('data-preset-placeholder')}` : ''),
  )

/**
 * The catalogue placeholder tail: every preset id in `CATALOG_PRESET_ORDER`
 * (R74) — the fixed head of that order is pinned explicitly in E160 below.
 */
const PLACEHOLDER_TAIL: readonly string[] = CATALOG_PRESET_ORDER.map((id) => `preset:${id}`)
async function typeQuery(query: string): Promise<void> {
  fireEvent.change(screen.getByPlaceholderText('搜索模型平台...'), { target: { value: query } })
  await waitFor(() => expect((screen.getByPlaceholderText('搜索模型平台...') as HTMLInputElement).value).toBe(query))
}

async function openFilterMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '筛选' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

describe('ProviderListColumn (specs/web R45–R49)', () => {
  it('partitions rows enabled-first, each side order-stable (E78/R47)', () => {
    renderColumn([
      provider('p_x', 'Legacy', { enabled: false }),
      provider('p_a', 'Anthropic'),
      provider('p_b', 'Beacon'),
      provider('p_y', 'Old', { enabled: false }),
    ])
    // R74: the catalogue placeholder rows follow every instance row.
    expect(rowIds()).toEqual(['p_a', 'p_b', 'p_x', 'p_y', ...PLACEHOLDER_TAIL])
  })

  it('finds a provider by its model id (E75/R45)', async () => {
    renderColumn([provider('p_a', 'My Cloud'), provider('p_c', 'Other')])
    await typeQuery('flux-pro')
    await waitFor(() => expect(rowIds()).toEqual(['p_a']))
    // The model haystack only loads while a query is present; clearing
    // restores the instances and the R74 catalogue placeholders.
    await typeQuery('   ')
    await waitFor(() => expect(rowIds()).toEqual(['p_a', 'p_c', ...PLACEHOLDER_TAIL]))
  })

  it('matches case-insensitively after trimming (E76/R45)', async () => {
    renderColumn([provider('p_a', 'My Cloud'), provider('p_c', 'Other')])
    await typeQuery('  MY C  ')
    await waitFor(() => expect(rowIds()).toEqual(['p_a']))
  })

  it('shows the no-results state when nothing matches (R45)', async () => {
    renderColumn([provider('p_a', 'My Cloud')])
    await typeQuery('zzz-no-match')
    expect(await screen.findByText('无结果')).toBeTruthy()
    expect(rowIds()).toEqual([])
  })

  it('filters enabled / disabled / all and highlights an active filter (E77/R46)', async () => {
    renderColumn([
      provider('p_a', 'Anthropic'),
      provider('p_x', 'Legacy', { enabled: false }),
      provider('p_c', 'Other'),
    ])
    const trigger = screen.getByRole('button', { name: '筛选' })
    expect(trigger.getAttribute('data-active')).toBe('false')

    await openFilterMenu()
    expect(screen.getByRole('menuitemradio', { name: '已启用' }).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('menuitemradio', { name: '已启用' }))
    // R74: 「已启用」 hides the placeholder rows (they have no instance).
    await waitFor(() => expect(rowIds()).toEqual(['p_a', 'p_c']))
    await waitFor(() => expect(trigger.getAttribute('data-active')).toBe('true'))

    await openFilterMenu()
    expect(screen.getByRole('menuitemradio', { name: '已启用' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: '已禁用' }))
    await waitFor(() => expect(rowIds()).toEqual(['p_x', ...PLACEHOLDER_TAIL]))

    await openFilterMenu()
    fireEvent.click(screen.getByRole('menuitemradio', { name: '全部' }))
    await waitFor(() => expect(rowIds()).toEqual(['p_a', 'p_c', 'p_x', ...PLACEHOLDER_TAIL]))
    await waitFor(() => expect(trigger.getAttribute('data-active')).toBe('false'))
  })

  it('folds same-preset instances into one collapsed group; singles stay rows (E79/R48)', async () => {
    renderColumn([
      provider('p_z1', 'ZhiPu One', { presetId: 'zhipu' }),
      provider('p_z2', 'ZhiPu Two', { presetId: 'zhipu' }),
      provider('p_s', 'Anthropic', { presetId: 'anthropic' }),
    ])
    // Presets with an instance render no placeholder; the rest of the
    // catalogue follows the instance rows (R74).
    expect(rowIds()).toEqual(['p_s', ...PLACEHOLDER_TAIL.filter((id) => id !== 'preset:zhipu' && id !== 'preset:anthropic')])
    const header = screen.getByTestId('provider-list-group-zhipu')
    expect(header.getAttribute('aria-expanded')).toBe('false')
// The group label is the localized preset label (R74).
    expect(header.textContent).toContain('智谱开放平台')
    expect(header.textContent).toContain('2')
    // Expand → both member rows appear; the group anchors at its first member,
    // before the single row that follows it.
    fireEvent.click(header)
    await waitFor(() =>
      expect(rowIds()).toEqual([
        'p_z1',
        'p_z2',
        'p_s',
        ...PLACEHOLDER_TAIL.filter((id) => id !== 'preset:zhipu' && id !== 'preset:anthropic'),
      ]),
    )
    // Collapse again.
    fireEvent.click(screen.getByTestId('provider-list-group-zhipu'))
    await waitFor(() =>
      expect(rowIds()).toEqual(['p_s', ...PLACEHOLDER_TAIL.filter((id) => id !== 'preset:zhipu' && id !== 'preset:anthropic')]),
    )
  })

  it('auto-expands the group containing the selected member (E80/R48)', () => {
    renderColumn(
      [provider('p_z1', 'ZhiPu One', { presetId: 'zhipu' }), provider('p_z2', 'ZhiPu Two', { presetId: 'zhipu' })],
      { selectedProviderId: 'p_z2' },
    )
    expect(screen.getByTestId('provider-list-group-zhipu').getAttribute('aria-expanded')).toBe('true')
    const row = document.querySelector('[data-part="provider-row"][data-provider-id="p_z2"]')
    expect(row?.getAttribute('aria-current')).toBe('page')
  })

  it('force-expands groups while a search query is active (E81/R45)', async () => {
    renderColumn([
      provider('p_z1', 'ZhiPu One', { presetId: 'zhipu' }),
      provider('p_z2', 'ZhiPu Two', { presetId: 'zhipu' }),
    ])
    expect(screen.getByTestId('provider-list-group-zhipu').getAttribute('aria-expanded')).toBe('false')
    await typeQuery('zhipu')
    await waitFor(() =>
      expect(screen.getByTestId('provider-list-group-zhipu').getAttribute('aria-expanded')).toBe('true'),
    )
    await waitFor(() => expect(rowIds()).toEqual(['p_z1', 'p_z2']))
  })

  it('renders the single-line row anatomy: framed icon, name, no subtitle, dot (E82/R49, R75 card U3)', () => {
    renderColumn([
      provider('p_anth', 'Anthropic', { presetId: 'anthropic' }),
      provider('p_custom', 'My Cloud'),
      provider('p_off', 'Sleepy', { enabled: false }),
    ])
    const presetRow = document.querySelector('[data-part="provider-row"][data-provider-id="p_anth"]')
    // The brand icon sits in a bordered rounded frame (R75).
    expect(presetRow?.querySelector('[data-provider-icon="anthropic"]')).not.toBeNull()
    expect(presetRow?.querySelector('span[class*="rounded-[6px]"]')).not.toBeNull()
    const customRow = document.querySelector('[data-part="provider-row"][data-provider-id="p_custom"]')
    const fallback = customRow?.querySelector('[data-provider-icon-fallback="true"]')
    expect(fallback?.textContent).toBe('M')
    // The type subtitle is gone (R75): no type label anywhere in the row.
    expect(presetRow?.textContent).not.toContain('OpenAI 兼容')
    // Enabled dot only on enabled rows.
    expect(document.querySelector('[data-part="provider-row"][data-provider-id="p_anth"] [data-part="provider-enabled-dot"]')).not.toBeNull()
    expect(document.querySelector('[data-part="provider-row"][data-provider-id="p_off"] [data-part="provider-enabled-dot"]')).toBeNull()
    expect(customRow?.querySelector('[data-part="provider-enabled-dot"]')).not.toBeNull()
  })

  it('renders the catalogue placeholder rows in the fixed order with no dot (E160/R74)', () => {
    renderColumn([])
    const placeholders = [...document.querySelectorAll('[data-part="provider-row"][data-preset-placeholder]')]
    expect(placeholders.length).toBeGreaterThan(19)
    expect(placeholders[0]?.getAttribute('data-preset-placeholder')).toBe('deepseek')
    expect(placeholders[1]?.getAttribute('data-preset-placeholder')).toBe('cherryin')
    expect(placeholders[4]?.getAttribute('data-preset-placeholder')).toBe('ovms')
    // The deepseek row shows the localized label (R74), no enabled dot.
    expect(placeholders[0]?.textContent).toContain('深度求索')
    expect(placeholders[0]?.querySelector('[data-part="provider-enabled-dot"]')).toBeNull()
  })

  it('creates a preset instance from a placeholder row and selects it (E161/R74)', async () => {
    const onCreated = vi.fn()
    const onSelect = vi.fn()
    const { api } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/models') return jsonResponse(200, MODELS)
      if (request.url.pathname === '/api/v1/providers' && request.method === 'POST') {
        return jsonResponse(201, provider('p_new', 'deepseek', { presetId: 'deepseek' }))
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    const queryClient = new QueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <ApiProvider api={api}>
              <ProviderListColumn
                providers={[]}
                api={api}
                selectedProviderId={null}
                onSelect={onSelect}
                onCreated={onCreated}
                onDeleted={noop}
              />
            </ApiProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    const row = document.querySelector('[data-part="provider-row"][data-preset-placeholder="deepseek"]') as HTMLElement
    fireEvent.click(row)
    await waitFor(() => expect(onCreated).toHaveBeenCalled())
    // The POST body is the picker's preset-instance body (R56/R57).
    expect(onCreated.mock.calls[0]?.[0]).toMatchObject({ id: 'p_new', presetId: 'deepseek' })
  })

  it('selects on click and marks the selected row with aria-current (R37/R49)', async () => {
    const onSelect = vi.fn()
    const view = renderColumn([provider('p_a', 'Anthropic'), provider('p_b', 'Beacon')], { onSelect })
    // The instance row, not the same-named catalogue placeholder (R74).
    fireEvent.click(document.querySelector('[data-part="provider-row"][data-provider-id="p_a"]') as HTMLElement)
    expect(onSelect).toHaveBeenCalledWith('p_a')
    // The selected state comes from the prop (the page owns the selection).
    view.rerender([provider('p_a', 'Anthropic'), provider('p_b', 'Beacon')], 'p_a')
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-part="provider-row"][data-provider-id="p_a"]')
          ?.getAttribute('aria-current'),
      ).toBe('page'),
    )
    expect(
      document.querySelector('[data-part="provider-row"][data-provider-id="p_b"]')?.getAttribute('aria-current'),
    ).toBeNull()
  })

  it('scrolls a newly selected row into view, skipping data-only refreshes (E83/R49)', async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    // jsdom rects are all zero — every row would read "fully visible".
    // Place the scroller at 0..100 and the second row below the fold.
    const rect = (top: number, bottom: number): DOMRect =>
      ({ top, bottom, height: bottom - top, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect
    try {
      const first = provider('p_a', 'Anthropic')
      const second = provider('p_b', 'Beacon')
      const view = renderColumn([first, second])
      await waitFor(() => expect(rowIds()).toEqual(['p_a', 'p_b', ...PLACEHOLDER_TAIL]))
      const scroller = document.querySelector('[data-part="provider-list-scroll"]') as HTMLElement
      const rowB = document.querySelector('[data-part="provider-row"][data-provider-id="p_b"]') as HTMLElement
      scroller.getBoundingClientRect = () => rect(0, 100)
      rowB.getBoundingClientRect = () => rect(200, 240)
      scrollIntoView.mockClear()
      // Selection change → the newly selected row scrolls into view.
      view.rerender([first, second], 'p_b')
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
      expect((scrollIntoView.mock.contexts[0] as HTMLElement | undefined)?.getAttribute('data-provider-id')).toBe('p_b')
      const call = scrollIntoView.mock.calls[0]?.[0] as ScrollIntoViewOptions | undefined
      expect(call?.block).toBe('nearest')
      scrollIntoView.mockClear()
      // Data refresh without a selection change → no viewport snap.
      view.rerender([first, second, provider('p_c', 'Other')], 'p_b')
      await waitFor(() => expect(rowIds()).toEqual(['p_a', 'p_b', 'p_c', ...PLACEHOLDER_TAIL]))
      expect(scrollIntoView).not.toHaveBeenCalled()
    } finally {
      scrollIntoView.mockRestore()
    }
  })
})
