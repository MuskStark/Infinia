/*
 * Model price lookup for the chat readouts (specs/web R169 ⑦⑧): the global
 * model list and the provider list through the SAME query hooks and keys
 * the settings pages read — one fetch serves the whole app, nothing here
 * refetches. The pure derivation lives in turnCost.ts; this file is only
 * the data seam.
 *
 * Bare chrome (no QueryClientProvider / no ApiProvider above — the
 * transcript tests render one) returns empty lists instead of throwing:
 * `useQuery` needs a client and `useOptionalApi`'s contract is "null means
 * every query stays disabled" (chat/session/api.tsx). An empty list prices
 * nothing, which is exactly the no-cost readout — the same degradation the
 * tests already rely on. The provider presence cannot flip mid-life, so
 * the early returns never change one component's hook order.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Model, Provider } from '@infinia/v2-protocol'

import { useAllModelsQuery } from '../../settings/queries.js'
import { useProvidersQuery } from '../../settings/providers/queries.js'
import { useOptionalApi } from '../session/api.js'

/** `useQueryClient` without the throw: null in bare chrome (no provider). */
function useOptionalQueryClient(): QueryClient | null {
  try {
    return useQueryClient()
  } catch {
    return null
  }
}

export interface ModelPricingSource {
  /** Every synced model (`GET /models`); empty until the catalog lands. */
  readonly models: readonly Model[]
  /** The provider list (first page — the settings pages' own seam). */
  readonly providers: readonly Provider[]
}

/** The catalogs the turn-cost and `task` card readouts price against. */
export function useModelPricing(): ModelPricingSource {
  const queryClient = useOptionalQueryClient()
  const api = useOptionalApi()
  if (queryClient === null || api === null) return { models: [], providers: [] }
  const models = useAllModelsQuery(api)
  const providers = useProvidersQuery(api)
  return { models: models.data ?? [], providers: providers.data?.items ?? [] }
}
