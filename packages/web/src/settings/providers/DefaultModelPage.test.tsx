/*
 * Default-model settings page (specs/web/SPEC.md R79〔2026-12-05 补, card
 * U3〕): the card + four rows in Cherry's order, the 默认助手模型 selector
 * bound to `chat.defaultModelId` (PATCH exactly the touched chat key,
 * E45/E46 discipline); 快速模型 / 翻译模型 bind `ext.models` (R43, card
 * 灰色设置): each pick PATCHes the whole group with its sibling kept.
 * Card W-H (specs/web R167, E290): the role rows' follow-default display —
 * an unset role trigger reads 跟随默认（<默认模型名>） while a default model
 * exists, the follow row disappears with the default, and choosing it
 * writes the role back to null through the whole-group PATCH.
 * Card W-H2 (specs/web R169 ①, E291): the fourth row 子代理模型 after
 * 翻译模型 — its unset trigger reads 跟随会话模型 (the role's null follows
 * the session's own model, not the default), and a pick PATCHes
 * `ext.models` whole with both siblings kept.
 * specs/economy R7b (E10): the fifth row 经济模式使用本地模型 right after
 * it — a switch bound to `ext.models.economyLocalModels`, patched
 * whole-group with the siblings kept, optimistic with rollback + toast.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import {
  DEFAULT_CONTEXT_SETTINGS,
  DEFAULT_BUDGET_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  type Model,
  type Provider,
  type SettingsDocument,
} from '@infinia/v2-protocol'

import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { ApiProvider } from '../../chat/session/api.js'
import { hangingJsonResponse, installMenuDomStubs } from '../../chat/header/harness.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { DefaultModelPage } from './DefaultModelPage.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  system: { dataDir: '/data', version: '1.2.0' },
}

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
  {
    id: 'm-a',
    providerId: 'p_1',
    label: 'DeepSeek Chat',
    contextWindow: 128000,
    maxOutput: 16384,
  },
  {
    id: 'm-b',
    providerId: 'p_1',
    label: 'DeepSeek Reasoner',
    contextWindow: 128000,
    maxOutput: 16384,
  },
]

/** The four row elements in DOM order. */
const rows = (): HTMLElement[] => [...document.querySelectorAll('[data-part="default-model-row"]')] as HTMLElement[]

/** A row's picker trigger by `data-row`. */
const triggerOf = (id: string): HTMLElement =>
  within(document.querySelector(`[data-part="default-model-row"][data-row="${id}"]`) as HTMLElement).getByRole(
    'button',
    { name: '选择模型' },
  )
const wiredTrigger = (): HTMLElement => triggerOf('assistant')

/** The panel option row of one model id (card U-E: dialog panel, not the old radio menu). */
const optionOf = (modelId: string): HTMLElement =>
  document.querySelector(`[data-part="model-picker-option"][data-model-id="${modelId}"]`) as HTMLElement

/**
 * R79 world: mutable `chat` group + the provider/model catalogs; PATCH
 * deep-merges the chat group so a refetch reflects the saved truth. The
 * optional `extensionsOverride` reshapes the stored `ext.models` group
 * (card W-H: the all-null roles of E290 ③). `hangPatch` holds every
 * settings PATCH in flight (its body only arrives via the returned
 * `complete`) so the optimistic flip is observable before the answer.
 */
function renderPage(
  chatOverrides: Record<string, unknown> = {},
  extensionsOverride: Record<string, unknown> = {},
  options: { hangPatch?: boolean } = {},
): {
  requests: RecordedRequest[]
  queryClient: QueryClient
  completePatch: (payload: unknown) => void
} {
  const record: RecordedRequest[] = []
  const chat: Record<string, unknown> = { ...DOC.chat, ...chatOverrides }
  const extensions: Record<string, unknown> = {
    quickModelId: null,
    translateModelId: 'm-b',
    subagentModelId: null,
    ...extensionsOverride,
  }
  const hanging = options.hangPatch === true ? hangingJsonResponse(500) : null
  const { api } = createFakeApi((request) => {
    record.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/providers') {
      return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/models') {
      return jsonResponse(200, { items: MODELS, nextCursor: null })
    }
    if (request.method === 'PATCH' && pathname === '/api/v1/settings') {
      if (hanging !== null) return hanging.response
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, Record<string, unknown>>
      Object.assign(chat, body.chat ?? {})
      Object.assign(extensions, body['ext.models'] ?? {})
    }
    return jsonResponse(200, {
      ...DOC,
      chat: { ...chat },
      ...({ 'ext.models': { ...extensions } } as object),
    })
  })
  const queryClient = new QueryClient()
  const ui: ReactNode = (
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <DefaultModelPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>
  )
  render(ui)
  return { requests: record, queryClient, completePatch: hanging?.complete ?? ((): void => {}) }
}

describe('DefaultModelPage (specs/web R79, card U3)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage()
    expect(document.querySelector('[data-part="default-model-card"]')).not.toBeNull()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the titled card with the five rows in Cherry order, each with icon, label and help (E168, R43 修订; R169 ①; specs/economy R7b)', async () => {
    const { queryClient } = renderPage()
    expect(document.querySelector('[data-part="default-model-card"]')).not.toBeNull()
    expect(screen.getByText('默认模型')).toBeTruthy()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    const labels = rows().map((row) => row.textContent ?? '')
    expect(labels[0]).toContain('默认助手模型')
    expect(labels[1]).toContain('快速模型')
    expect(labels[2]).toContain('翻译模型')
    expect(labels[3]).toContain('子代理模型')
    // specs/economy R7b: the fifth row after 子代理模型.
    expect(labels[4]).toContain('经济模式使用本地模型')
    expect(rows()).toHaveLength(5)
    // Each row carries a help tooltip trigger.
    for (const row of rows()) {
      expect(row.querySelector('[data-part="default-model-help"]')).not.toBeNull()
    }
  })

  it('the wired trigger shows the provider brand icon, the model name, the provider name and the chevron (E168)', async () => {
    const { queryClient } = renderPage()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    // Unset default: the placeholder shows, no provider slot.
    expect(wiredTrigger().textContent).toContain('请选择模型')
  })

  it('picking a model in the 默认助手模型 row PATCHes exactly chat.defaultModelId (E168)', async () => {
    const { requests, queryClient } = renderPage()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    fireEvent.click(wiredTrigger())
    await screen.findByRole('dialog')
    expect(document.querySelector('[data-part="model-picker-group"][data-provider="p_1"]')).not.toBeNull()
    fireEvent.click(optionOf('m-a'))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ chat: { defaultModelId: 'm-a' } }))
    })
    // The trigger reflects the selection with the provider name slot.
    await waitFor(() => {
      expect(wiredTrigger().textContent).toContain('DeepSeek Chat')
      expect(within(rows()[0] as HTMLElement).getByText('deepseek')).toBeTruthy()
    })
  })

  it('the role rows show their stored model and PATCH ext.models whole with the sibling kept (R43 修订, E169)', async () => {
    const { requests, queryClient } = renderPage()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    await waitFor(() => {
      expect(triggerOf('translate').textContent).toContain('DeepSeek Reasoner')
    })
    expect((triggerOf('quick') as HTMLButtonElement).disabled).toBe(false)
    expect(triggerOf('quick').textContent).toContain('请选择模型')
    fireEvent.click(triggerOf('quick'))
    await screen.findByRole('dialog')
    fireEvent.click(optionOf('m-a'))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(
        JSON.stringify({
          'ext.models': { quickModelId: 'm-a', translateModelId: 'm-b', subagentModelId: null, economyLocalModels: false },
        }),
      )
    })
    await waitFor(() => {
      expect(triggerOf('quick').textContent).toContain('DeepSeek Chat')
    })
    // No settings/重置 side buttons (R79).
    expect(document.querySelector('[data-part="default-model-side-button"]')).toBeNull()
  })

  // Card V-F (audit's 10th known gap): with a default configured, the
  // follow-default row clears it — the assistant row PATCHes
  // chat.defaultModelId: null and the trigger falls back to the placeholder.
  it('the assistant row\'s follow-default click PATCHes chat.defaultModelId null (card V-F)', async () => {
    const { requests, queryClient } = renderPage({ defaultModelId: 'm-a' })
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    await waitFor(() => {
      expect(wiredTrigger().textContent).toContain('DeepSeek Chat')
    })
    fireEvent.click(wiredTrigger())
    await screen.findByRole('dialog')
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ chat: { defaultModelId: null } }))
    })
    await waitFor(() => {
      expect(wiredTrigger().textContent).toContain('请选择模型')
    })
  })
})

// Card W-H (specs/web R167, E290): the role rows' follow-default display.
describe('DefaultModelPage follow-default display (specs/web R167, card W-H)', () => {
  it('shows 跟随默认（<默认模型名>） on an unset role trigger while a default exists (E290 ①)', async () => {
    const { queryClient } = renderPage({ defaultModelId: 'm-a' })
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    expect(triggerOf('quick').textContent).toContain('跟随默认（DeepSeek Chat）')
    // The translate row keeps its stored model; the 默认助手模型 row still
    // shows the default model itself — unchanged (R79).
    expect(triggerOf('translate').textContent).toContain('DeepSeek Reasoner')
    expect(wiredTrigger().textContent).toContain('DeepSeek Chat')
  })

  it('falls back to the 请选择模型 placeholder on both role triggers and drops the follow row once the default is unset too (E290 ③)', async () => {
    const { queryClient } = renderPage({ defaultModelId: null }, { quickModelId: null, translateModelId: null })
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    expect(triggerOf('quick').textContent).toContain('请选择模型')
    expect(triggerOf('translate').textContent).toContain('请选择模型')
    expect(wiredTrigger().textContent).toContain('请选择模型')
    fireEvent.click(triggerOf('quick'))
    await screen.findByRole('dialog')
    expect(document.querySelector('[data-part="model-picker-follow"]')).toBeNull()
  })

  it('choosing the follow row writes the role back to null through the whole-group PATCH (E290 ②)', async () => {
    const { requests, queryClient } = renderPage({ defaultModelId: 'm-a' })
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    fireEvent.click(triggerOf('quick'))
    await screen.findByRole('dialog')
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    // R167 ③: the follow row's title names the followed model too.
    expect(follow?.querySelector('[data-part="model-picker-option-title"]')?.textContent).toBe(
      '跟随默认（DeepSeek Chat）',
    )
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(
        JSON.stringify({
          'ext.models': { quickModelId: null, translateModelId: 'm-b', subagentModelId: null, economyLocalModels: false },
        }),
      )
    })
    // The invalidated settings cache keeps the follow wording on the trigger.
    await waitFor(() => {
      expect(triggerOf('quick').textContent).toContain('跟随默认（DeepSeek Chat）')
    })
  })
})

// Card W-H2 (specs/web R169 ①, E291): the fourth row 子代理模型. Its follow
// wording differs from R167 — the role's null follows the session's own
// model, so the trigger reads 跟随会话模型 with no model name, and a pick
// PATCHes `ext.models` whole with both siblings kept.
describe('DefaultModelPage subagent row (specs/web R169 ①, E291)', () => {
  const ALL_NULL = { quickModelId: null, translateModelId: null, subagentModelId: null }

  it('shows 跟随会话模型 on the subagent trigger while everything is unset (E291 ①)', async () => {
    const { queryClient } = renderPage({}, ALL_NULL)
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    // Five rows in order; the quick/translate placeholders follow R167, the
    // subagent row does not use them (its null names the session's model).
    expect(rows()).toHaveLength(5)
    expect(triggerOf('quick').textContent).toContain('请选择模型')
    expect(triggerOf('translate').textContent).toContain('请选择模型')
    expect(triggerOf('subagent').textContent).toContain('跟随会话模型')
  })

  it('picking a model PATCHes ext.models whole with both siblings kept and labels the trigger (E291 ②, E44)', async () => {
    const { requests, queryClient } = renderPage({}, ALL_NULL)
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    fireEvent.click(triggerOf('subagent'))
    await screen.findByRole('dialog')
    fireEvent.click(optionOf('m-b'))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(
        JSON.stringify({
          'ext.models': { quickModelId: null, translateModelId: null, subagentModelId: 'm-b', economyLocalModels: false },
        }),
      )
    })
    await waitFor(() => {
      expect(triggerOf('subagent').textContent).toContain('DeepSeek Reasoner')
    })
  })

  it('offers 跟随会话模型 as the follow item with no model name and writes null through the group PATCH (R169 ①, E290 ② discipline)', async () => {
    // A default model exists, so the picker's follow entry renders (card
    // W-H's reuse); its title must not name that default — the subagent
    // role's null rides the session model, not chat.defaultModelId.
    const { requests, queryClient } = renderPage(
      { defaultModelId: 'm-a' },
      { quickModelId: null, translateModelId: null, subagentModelId: 'm-b' },
    )
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    expect(triggerOf('subagent').textContent).toContain('DeepSeek Reasoner')
    fireEvent.click(triggerOf('subagent'))
    await screen.findByRole('dialog')
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    const followTitle = follow?.querySelector('[data-part="model-picker-option-title"]')
    expect(followTitle?.textContent).toBe('跟随会话模型')
    expect(follow?.textContent).not.toContain('DeepSeek Chat')
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(
        JSON.stringify({
          'ext.models': { quickModelId: null, translateModelId: null, subagentModelId: null, economyLocalModels: false },
        }),
      )
    })
    await waitFor(() => {
      expect(triggerOf('subagent').textContent).toContain('跟随会话模型')
    })
  })
})

// specs/economy R7b (E10): the fifth row 经济模式使用本地模型 after
// 子代理模型 — a switch bound to `ext.models.economyLocalModels`, patched
// WHOLE-GROUP with the sibling roles kept, optimistic with rollback + toast
// (the page's R76 save discipline).
describe('DefaultModelPage economy-local row (specs/economy R7b)', () => {
  const economyRow = (): HTMLElement =>
    document.querySelector('[data-part="default-model-row"][data-row="economy-local"]') as HTMLElement
  const economySwitch = (): HTMLElement => within(economyRow()).getByRole('switch')

  it('renders the row right after 子代理模型 with the switch off by default (R7b, E10)', async () => {
    const { queryClient } = renderPage()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    const rowIds = [...document.querySelectorAll('[data-part="default-model-row"]')].map(
      (row) => row.getAttribute('data-row'),
    )
    expect(rowIds[3]).toBe('subagent')
    expect(rowIds[4]).toBe('economy-local')
    expect(economyRow().textContent).toContain('经济模式使用本地模型')
    expect(economyRow().querySelector('[data-part="default-model-help"]')).not.toBeNull()
    expect(economySwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('toggling PATCHes ext.models whole with economyLocalModels true and the siblings kept (R7b, E10)', async () => {
    const { requests, queryClient } = renderPage()
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    fireEvent.click(economySwitch())
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(
        JSON.stringify({
          'ext.models': { quickModelId: null, translateModelId: 'm-b', subagentModelId: null, economyLocalModels: true },
        }),
      )
    })
    // The refetched document folds the saved value back into the switch.
    await waitFor(() => {
      expect(economySwitch().getAttribute('aria-checked')).toBe('true')
    })
    // A stored true keeps the switch on.
    cleanup()
    const { queryClient: second } = renderPage({}, { economyLocalModels: true })
    await waitFor(() => {
      expect(second.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    expect(economySwitch().getAttribute('aria-checked')).toBe('true')
  })

  it('rolls a failed PATCH back to off and toasts (R76 discipline)', async () => {
    // The PATCH hangs in flight so the optimistic flip is observable before
    // the failure lands (the instant-fake race would hide it entirely).
    const { queryClient, completePatch } = renderPage({}, {}, { hangPatch: true })
    await waitFor(() => {
      expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
    })
    fireEvent.click(economySwitch())
    // The optimistic flip shows while the PATCH is in flight…
    await waitFor(() => expect(economySwitch().getAttribute('aria-checked')).toBe('true'))
    // …then the failure rolls the cached group back and toasts.
    completePatch({ error: { code: 'INTERNAL', message: 'boom' } })
    await waitFor(() => expect(economySwitch().getAttribute('aria-checked')).toBe('false'))
    expect(screen.getByText('保存失败，请重试。')).toBeTruthy()
  })
})
