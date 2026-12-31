/*
 * The 计费 card (specs/web R169 ③, E292): the card's rows in free vs api
 * mode, the three exact PATCH bodies (to-api with the currency in one
 * request, away-from-api mode-only with the stored currency surviving, a
 * currency change repeating the api mode), the USD resting value when no
 * currency is stored, and the rollback+toast failure path — all against a
 * recording fake Api in the ProvidersPage.test style.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { useState, type ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import { initI18n } from '../../../i18n/index.js'
import { ProviderBillingCard, defaultCurrencyFor } from './billing.js'

// The i18n instance is kept so a test can move the UI language: the resting
// currency follows it (zh → CNY, en → USD).
let i18n: Awaited<ReturnType<typeof initI18n>>

beforeAll(async () => {
  i18n = await initI18n()
})

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('zh')
})

const provider = (overrides: Partial<Provider> = {}): Provider => ({
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'DeepSeek',
  hasApiKey: true,
  ...overrides,
})

interface BillingBehavior {
  patchStatus?: number
}

interface BillingWorld {
  requests: RecordedRequest[]
  /** The fake's stored provider (mutated by every PATCH it answered). */
  stored(): Provider
}

function renderBilling(initial: Provider, behavior: BillingBehavior = {}): BillingWorld {
  let stored = initial
  const record: RecordedRequest[] = []
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/providers/p_1' && request.method === 'PATCH') {
      if (behavior.patchStatus !== undefined) {
        return jsonResponse(behavior.patchStatus, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      stored = { ...stored, ...body }
      return jsonResponse(200, stored)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })

  // The pane's cache flow: every onSaved (optimistic guess, server answer,
  // rollback) replaces the provider, exactly like the header harness.
  function Fixture(): ReactNode {
    const [current, setCurrent] = useState<Provider>(stored)
    return (
      <ApiProvider api={api as Api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <ProviderBillingCard provider={current} api={api} onSaved={setCurrent} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    )
  }
  render(<Fixture />)
  return { requests: record, stored: () => stored }
}

const patches = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/providers/p_1')

const modeButton = (value: string): HTMLButtonElement =>
  document.querySelector(`[data-part="billing-mode"] [data-value="${value}"]`) as HTMLButtonElement

const currencyButton = (value: string): HTMLButtonElement =>
  document.querySelector(`[data-part="billing-currency"] [data-value="${value}"]`) as HTMLButtonElement

describe('ProviderBillingCard (specs/web R169 ③, E292)', () => {
  it('a provider without billingMode reads as free: only the mode row renders', () => {
    renderBilling(provider())
    expect(screen.getByText('计费')).toBeTruthy()
    expect(modeButton('free').getAttribute('aria-pressed')).toBe('true')
    expect(modeButton('subscription').getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('[data-part="billing-currency"]')).toBeNull()
    expect(document.querySelector('[data-part="billing-note"]')).toBeNull()
  })

  // 〔2026-12-26 补 · 用户指令〕the resting currency follows the UI language.
  it('rests on CNY under the Chinese UI and on USD under any other language', async () => {
    expect(defaultCurrencyFor('zh')).toBe('CNY')
    expect(defaultCurrencyFor('zh-CN')).toBe('CNY')
    expect(defaultCurrencyFor('en')).toBe('USD')
    expect(defaultCurrencyFor('ja')).toBe('USD')
    expect(defaultCurrencyFor(undefined)).toBe('USD')
    const world = renderBilling(provider())
    fireEvent.click(modeButton('api'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({ billingMode: 'api', currency: 'CNY' })
    await waitFor(() => expect(currencyButton('CNY').getAttribute('aria-pressed')).toBe('true'))
  })

  it('switching to api PATCHes mode + currency in ONE request and reveals the currency row and note (English UI: USD resting)', async () => {
    await i18n.changeLanguage('en')
    const world = renderBilling(provider())
    fireEvent.click(modeButton('api'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      billingMode: 'api',
      currency: 'USD',
    })
    await waitFor(() => expect(document.querySelector('[data-part="billing-currency"]')).not.toBeNull())
    expect(currencyButton('USD').getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('[data-part="billing-note"]')).not.toBeNull()
    expect(document.querySelector('[data-part="billing-row"][data-row="currency"]')).not.toBeNull()
  })

  it('a currency change PATCHes {billingMode:"api", currency} (E292)', async () => {
    const world = renderBilling(provider({ billingMode: 'api', currency: 'USD' }))
    fireEvent.click(currencyButton('CNY'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({
      billingMode: 'api',
      currency: 'CNY',
    })
    await waitFor(() => expect(currencyButton('CNY').getAttribute('aria-pressed')).toBe('true'))
  })

  it('switching away to subscription PATCHes the mode only and keeps the stored currency (E292)', async () => {
    const world = renderBilling(provider({ billingMode: 'api', currency: 'CNY' }))
    expect(currencyButton('CNY').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(modeButton('subscription'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(JSON.parse(patches(world.requests)[0]?.bodyText ?? '')).toEqual({ billingMode: 'subscription' })
    await waitFor(() => expect(document.querySelector('[data-part="billing-currency"]')).toBeNull())
    // The resource kept its currency; re-entering api rides it, not USD.
    expect(world.stored().currency).toBe('CNY')
    fireEvent.click(modeButton('api'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(2))
    expect(JSON.parse(patches(world.requests)[1]?.bodyText ?? '')).toEqual({ billingMode: 'api', currency: 'CNY' })
  })

  it('a failed PATCH rolls the card back and toasts (R76 discipline)', async () => {
    const world = renderBilling(provider({ billingMode: 'api', currency: 'CNY' }), { patchStatus: 500 })
    fireEvent.click(modeButton('free'))
    await waitFor(() => expect(patches(world.requests)).toHaveLength(1))
    expect(await screen.findByText('保存失败，请重试。')).toBeTruthy()
    await waitFor(() => expect(modeButton('api').getAttribute('aria-pressed')).toBe('true'))
    expect(world.stored().billingMode).toBe('api')
  })

  it('the mode row carries the help tooltip trigger', () => {
    renderBilling(provider())
    expect(document.querySelector('[data-part="billing-help"]')).not.toBeNull()
    expect(screen.getByRole('img', { name: 'API 按量计费的提供商为每个模型单独设置输入、输出单价；免费与订阅的用量不计费。' })).toBeTruthy()
  })

  it('clicking the pressed option sends nothing', () => {
    const world = renderBilling(provider())
    fireEvent.click(modeButton('free'))
    expect(patches(world.requests)).toHaveLength(0)
  })
})
