/*
 * The 预算 card on the usage page (specs/workflow R20): it shows the `budget`
 * settings group, and saving PATCHes it — an empty limit goes out as `null`
 * (unlimited) and an invalid value is refused before any request.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../../test/chatHarness.js'
import { createFakePlatform } from '../../../test/fakePlatform.js'
import { initI18n } from '../../../i18n/index.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { BudgetCard, parseLimit } from './BudgetCard.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  memory: DEFAULT_MEMORY_SETTINGS,
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  client: {},
  system: { dataDir: '/data', version: '1.2.0' },
}

const patches: unknown[] = []

function handler(): FetchHandler {
  return (request) => {
    const path = request.url.pathname
    if (path === '/api/v1/settings' && request.method === 'GET') return jsonResponse(200, DOC)
    if (path === '/api/v1/settings' && request.method === 'PATCH') {
      const body = JSON.parse(request.bodyText ?? '{}') as { budget?: SettingsDocument['budget'] }
      patches.push(body)
      return jsonResponse(200, { ...DOC, budget: body.budget ?? DOC.budget })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

function renderCard(): void {
  const { api } = createFakeApi(handler())
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <BudgetCard />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
}

describe('BudgetCard (specs/workflow R20)', () => {
  it('shows the loaded limits and saves edited ones', async () => {
    renderCard()
    const tokens = await screen.findByLabelText('Token 上限')
    await waitFor(() => expect((screen.getByLabelText('窗口（小时）') as HTMLInputElement).value).toBe('24'))
    expect((tokens as HTMLInputElement).value).toBe('')

    fireEvent.change(screen.getByLabelText('Token 上限'), { target: { value: '50000' } })
    fireEvent.change(screen.getByLabelText('请求数上限'), { target: { value: '120' } })
    fireEvent.change(screen.getByLabelText('窗口（小时）'), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await screen.findByText('预算已保存')
    expect(patches).toEqual([{ budget: { windowMs: 6 * 60 * 60 * 1000, maxTokens: 50000, maxRequests: 120 } }])
  })

  it('sends a cleared limit as null (unlimited)', async () => {
    renderCard()
    const tokens = (await screen.findByLabelText('Token 上限')) as HTMLInputElement
    fireEvent.change(tokens, { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches).toHaveLength(1))
    fireEvent.change(tokens, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(patches).toHaveLength(2))
    expect(patches[1]).toEqual({ budget: { windowMs: 86_400_000, maxTokens: null, maxRequests: null } })
  })

  // The number fields already stop letters and negatives in the browser
  // (type/min); the save path re-checks, so nothing invalid can be sent.
  it('parses limits strictly: empty is unlimited, anything odd is invalid', () => {
    expect(parseLimit('')).toBeNull()
    expect(parseLimit(' 5000 ')).toBe(5000)
    expect(parseLimit('0')).toBe(0)
    for (const odd of ['-5', 'lots', '1e9', 'Infinity', '12px']) expect(parseLimit(odd), odd).toBe('invalid')
  })
})
