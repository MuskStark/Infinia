import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import type { Provider, ProviderList } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { PROVIDERS_QUERY_KEY as CHAT_PROVIDERS_QUERY_KEY } from '../../chat/header/useSessionModelAndSandbox.js'
import { createFakeApi, jsonResponse } from '../../test/chatHarness.js'
import { PROVIDERS_QUERY_KEY, providerModelsQueryKey, useProvidersQuery } from './queries.js'

/**
 * Cache-key separation (specs/web R58, card C2/D): the chat header seam
 * stores `Provider[]` under `['providers']` while the settings page stores
 * the `ProviderList` envelope under `['providers','list']`. The two seams
 * used to share `['providers']` and clobber each other's shape — the header
 * wrote a flat array the settings page then read as an envelope (and vice
 * versa). These cases pin the split; they fail against the shared-key code.
 */

afterEach(cleanup)

const LIST_ENVELOPE: ProviderList = {
  items: [
    { id: 'p_1', providerType: 'openai-compatible', name: 'DeepSeek', presetId: 'deepseek', hasApiKey: true },
  ],
  nextCursor: null,
}

describe('providers cache keys (specs/web R58, card C2/D)', () => {
  it('the settings list key and the chat header key are distinct (E100)', () => {
    expect(CHAT_PROVIDERS_QUERY_KEY).toEqual(['providers'])
    expect(PROVIDERS_QUERY_KEY).toEqual(['providers', 'list'])
    expect(JSON.stringify(PROVIDERS_QUERY_KEY)).not.toBe(JSON.stringify(CHAT_PROVIDERS_QUERY_KEY))
    // The settings models key derives from the settings key, not the chat one.
    expect(providerModelsQueryKey('p_1')).toEqual(['providers', 'list', 'p_1', 'models'])
  })

  it('a header-written flat list never satisfies the settings query; each seam keeps its shape (E100)', async () => {
    // The chat header seam already holds its shape under its own key.
    const seeded: Provider[] = [LIST_ENVELOPE.items[0] as Provider]
    const { api, requests } = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/providers') return jsonResponse(200, LIST_ENVELOPE)
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    queryClient.setQueryData(CHAT_PROVIDERS_QUERY_KEY, seeded)

    let probeItems: ProviderList['items'] | undefined
    function Probe(): ReactNode {
      const query = useProvidersQuery(api)
      probeItems = query.data?.items
      return null
    }
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <Probe />
        </ApiProvider>
      </QueryClientProvider>,
    )

    // The settings query does its own fetch and reads an envelope — with the
    // old shared key the seeded Provider[] counted as fresh data and
    // `data.items` stayed undefined.
    await waitFor(() => expect(probeItems).toHaveLength(1))
    expect(requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/providers')).toBe(
      true,
    )
    const chatData = queryClient.getQueryData<Provider[]>(CHAT_PROVIDERS_QUERY_KEY)
    expect(Array.isArray(chatData)).toBe(true)
    const settingsData = queryClient.getQueryData<ProviderList>(PROVIDERS_QUERY_KEY)
    expect(Array.isArray(settingsData)).toBe(false)
    expect(settingsData?.items).toHaveLength(1)
  })

  it('invalidating the chat prefix marks the settings query stale (the page refresh bridge, R58)', async () => {
    const { api } = createFakeApi(() =>
      jsonResponse(200, { items: [], nextCursor: null } satisfies ProviderList),
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    let gotItems = false
    function Probe(): ReactNode {
      const query = useProvidersQuery(api)
      gotItems = (query.data?.items ?? []).length === 0
      return null
    }
    render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <Probe />
        </ApiProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(gotItems).toBe(true))
    expect(queryClient.getQueryState(PROVIDERS_QUERY_KEY)?.isInvalidated).toBe(false)
    void queryClient.invalidateQueries({ queryKey: CHAT_PROVIDERS_QUERY_KEY })
    await waitFor(() => expect(queryClient.getQueryState(PROVIDERS_QUERY_KEY)?.isInvalidated).toBe(true))
  })
})
