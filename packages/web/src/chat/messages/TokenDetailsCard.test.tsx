// specs/web R169 ⑦ / E293 acceptance: a settled turn whose model is priced
// (API-billing provider, currency set) gains `· ¥5` on the settled trigger
// line and a 「花费」 row in the hover card with the muted 输入/输出 split
// beneath it — computed by the protocol's `costOf` (E293's "计算用的是协议
// 导出的 costOf"). A subscription-provider model, an unpriced model, a
// streaming turn and a usage-less stopped turn show nothing — never ¥0.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Model, Provider } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { AssistantMeta } from './MessageFooter.js'
import { TokenDetailsCard } from './TokenDetailsCard.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

/** The E293 world: m-a is priced 2/8 CNY on the api provider, m-s is on the
 *  subscription provider, m-f sits on the api provider without a price. */
const MODELS: Model[] = [
  {
    id: 'm-a',
    providerId: 'p_1',
    label: 'DeepSeek Chat',
    contextWindow: 128000,
    maxOutput: 16384,
    pricing: { input: 2, output: 8 },
  },
  { id: 'm-s', providerId: 'p_2', label: 'Sub Model', contextWindow: 128000, maxOutput: 16384 },
  { id: 'm-f', providerId: 'p_1', label: 'Unpriced Model', contextWindow: 128000, maxOutput: 16384 },
]
const PROVIDERS: Provider[] = [
  {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'deepseek',
    presetId: 'deepseek',
    hasApiKey: true,
    billingMode: 'api',
    currency: 'CNY',
  },
  {
    id: 'p_2',
    providerType: 'openai-compatible',
    name: 'sub',
    presetId: 'sub',
    hasApiKey: true,
    billingMode: 'subscription',
  },
]

const handler: FetchHandler = (request) => {
  const { pathname } = request.url
  if (request.method === 'GET' && pathname === '/api/v1/models') {
    return jsonResponse(200, { items: MODELS, nextCursor: null })
  }
  if (request.method === 'GET' && pathname === '/api/v1/providers') {
    return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
  }
  return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
}

/** The E293 turn usage: 1.5M input / 250k output at 2/8 CNY per 1M → ¥5. */
const USAGE = { inputTokens: 1_500_000, outputTokens: 250_000 }

// `model` rides a rest tuple on purpose: a plain default parameter would turn
// the "no model" argument (`undefined`) into 'm-a' and hide that case.
function renderCard(usage: typeof USAGE = USAGE, ...[model]: [model?: string]): void {
  const fake = createFakeApi(handler)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiProvider api={fake.api}>
        <TokenDetailsCard usage={usage} tokensText="1750000 Tokens" speedText="20 Token/秒" model={model === undefined ? 'm-a' : model} />
      </ApiProvider>
    </QueryClientProvider>,
  )
}

/** `label/value` pairs of the rendered details rows, in order. */
function rowsOf(): string[][] {
  return Array.from(document.querySelectorAll('[data-part="token-details-row"]')).map((row) => {
    const [label, value] = row.querySelectorAll('span')
    return [label?.textContent ?? '', value?.textContent ?? '']
  })
}

describe('settled turn cost on the trigger line (specs/web R169 ⑦, E293)', () => {
  it('appends the formatted total to the settled readout once the catalogs land', async () => {
    renderCard()
    await waitFor(() => {
      expect(document.querySelector('[data-part="assistant-meta-cost"]')?.textContent).toBe('¥5')
    })
    // The original E293 readout is intact, the cost rides after the speed.
    expect(document.querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('1750000 Tokens')
    expect(document.querySelector('[data-part="assistant-meta-speed"]')?.textContent).toBe('20 Token/秒')
  })

  it('shows nothing — no suffix — before the price facts arrive', () => {
    renderCard()
    expect(document.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
    expect(document.querySelector('[data-part="assistant-meta-tokens-value"]')?.textContent).toBe('1750000 Tokens')
  })

  it('shows nothing for a subscription-provider model, an unpriced model or no model', async () => {
    renderCard(USAGE, 'm-s')
    await act(async () => {}) // let the catalogs land
    expect(document.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
    cleanup()
    renderCard(USAGE, 'm-f')
    await act(async () => {})
    expect(document.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
    cleanup()
    renderCard(USAGE)
    await act(async () => {})
    expect(document.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
  })
})

describe('the hover card cost row (specs/web R169 ⑦, E293)', () => {
  it('adds the 「花费」 row with the total and the muted 输入/输出 split', async () => {
    renderCard()
    await waitFor(() => {
      expect(document.querySelector('[data-part="assistant-meta-cost"]')?.textContent).toBe('¥5')
    })
    vi.useFakeTimers()
    const trigger = document.querySelector('[data-part="assistant-meta-tokens"]')
    if (trigger === null) throw new Error('trigger missing')
    fireEvent.focus(trigger)
    act(() => {
      vi.advanceTimersByTime(250) // openDelay 200 + margin
    })
    // The E279 field rows keep their exact order; 花费 follows 总计.
    expect(rowsOf()).toEqual([
      ['输入', '1500000'],
      ['输出', '250000'],
      ['总计', '1750000'],
      ['花费', '¥5'],
      ['模型', 'm-a'],
      ['速度', '20 Token/秒'],
    ])
    const split = document.querySelector('[data-part="token-details-cost-split"]')
    expect(split?.textContent).toBe('输入 ¥3 · 输出 ¥2')
    expect(split?.className).toContain('text-[color:var(--text-3)]')
    fireEvent.blur(trigger)
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(document.querySelector('[data-part="token-details-card"]')).toBeNull()
  })

  it('a subscription-provider turn card has no cost row at all', async () => {
    renderCard(USAGE, 'm-s')
    await act(async () => {})
    vi.useFakeTimers()
    const trigger = document.querySelector('[data-part="assistant-meta-tokens"]')
    if (trigger === null) throw new Error('trigger missing')
    fireEvent.focus(trigger)
    act(() => {
      vi.advanceTimersByTime(250)
    })
    expect(rowsOf().some(([label]) => label === '花费')).toBe(false)
    expect(document.querySelector('[data-part="token-details-cost-split"]')).toBeNull()
  })
})

describe('live turns never price (specs/web R169 ⑦)', () => {
  it('the streaming state keeps the status phrase and renders no trigger', () => {
    const { container } = render(
      <AssistantMeta outcome="streaming" activePart="text" usage={USAGE} tokensText="80 Tokens" />,
    )
    expect(container.querySelector('[data-part="assistant-status-text"]')?.textContent).toBe('正在回复…')
    expect(container.querySelector('[data-part="assistant-meta-tokens"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
  })

  it('a stopped turn without usage (failed / cancelled) renders no cost', () => {
    const { container } = render(<AssistantMeta outcome="stopped" activePart={null} tokensText="80 Tokens" />)
    expect(container.querySelector('[data-part="assistant-meta-cost"]')).toBeNull()
    expect(container.querySelector('[data-part="assistant-meta-tokens-value"]')).toBeNull()
  })
})
