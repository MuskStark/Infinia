// Provider data hooks for the settings page (specs/web/SPEC.md R13, card
// W2; R58 cache-key split, card C2/D): the provider list and one provider's
// synced models. The settings page owns its own `['providers','list']` slot
// holding the `ProviderList` envelope; the chat header keeps `['providers']`
// holding a flat `Provider[]` — one shape per key, the slots never collide
// (R58: the old shared `['providers']` key carried two shapes that clobbered
// each other). Cross-seam refresh rides prefix invalidation: `['providers']`
// covers `['providers','list']`, so the page invalidates the chat key after
// a create/delete/save and the header pickers stay fresh.
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { ModelList, ProviderList } from '@infinia/v2-protocol'

import { PROVIDERS_QUERY_KEY as CHAT_PROVIDERS_QUERY_KEY } from '../../chat/header/useSessionModelAndSandbox.js'

/**
 * The settings list key (R58, card C2/D): `ProviderList` envelope in, out.
 * ProviderDetail and the page read/write this key with the same shape.
 */
export const PROVIDERS_QUERY_KEY = ['providers', 'list'] as const

/** The chat header's flat `Provider[]` seam; the root prefix of both keys. */
export { CHAT_PROVIDERS_QUERY_KEY }

/** Cursor-paginated like the resource; the page reads the first page only. */
const FIRST_PAGE = {} as const

export function useProvidersQuery(api: Api | null) {
  return useQuery<ProviderList, ApiError>({
    queryKey: PROVIDERS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('useProvidersQuery requires an ApiProvider above the component.')
      }
      return api.providers.listProviders(FIRST_PAGE, { signal })
    },
    enabled: api !== null,
  })
}

/** The synced model list of one provider (R13); derived from the settings key. */
export function providerModelsQueryKey(providerId: string | null): readonly unknown[] {
  return [...PROVIDERS_QUERY_KEY, providerId ?? '', 'models']
}

export function useProviderModelsQuery(api: Api | null, providerId: string | null) {
  return useQuery<ModelList, ApiError>({
    queryKey: providerModelsQueryKey(providerId),
    queryFn: ({ signal }) => {
      if (api === null || providerId === null) {
        throw new Error('useProviderModelsQuery requires an Api and a provider id.')
      }
      return api.providers.listProviderModels(providerId, FIRST_PAGE, { signal })
    },
    enabled: api !== null && providerId !== null,
  })
}
