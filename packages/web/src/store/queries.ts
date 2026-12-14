/*
 * React-query seams of the store page (cards R10.22 / R10.23): the catalog
 * (one query per search/kind filter — the empty filter doubles as the aside's
 * count source), the install ledger, the update check and the config, plus
 * the global-event tap that re-reads everything after a `store.changed`
 * (specs/store R14: install/update/uninstall announce themselves on the
 * global stream, so the page never polls).
 */
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Event } from '@infinia/v2-client'

import { useApi } from '../chat/session/api.js'
import { useGlobalEvents } from '../chat/session/globalEvents.js'
import type { EventStreamConnect } from '../chat/session/stream.js'

/** The catalog filter a query carries; empty strings keep the key flat. */
export interface StoreCatalogFilter {
  query?: string | undefined
  kind?: 'mcp' | 'skill' | undefined
}

/** Query key tree; invalidating `storeKeys.all` re-reads every store read. */export const storeKeys = {
  all: ['store'] as const,
  catalog: (filter: StoreCatalogFilter) => ['store', 'catalog', filter.query ?? '', filter.kind ?? ''] as const,
  installed: () => ['store', 'installed'] as const,
  updates: () => ['store', 'updates'] as const,
  config: () => ['store', 'config'] as const,
}

/**
 * Every store read that reaches the cloud retries once, half a second later
 * — never the query library's default three times with growing waits (about
 * seven seconds before the first error state). A cloud that is not
 * configured, or a catalog that fails its signature check, answers at once
 * and permanently, and that state is the store's first screen: the
 * walkthrough measured 7.2 s of skeleton cards before the message showed
 * (the tools listing made the same mistake, card R9.7).
 */
const CLOUD_READ_RETRY = { retry: 1, retryDelay: 500 }

/** The unfiltered catalog — the aside's per-kind counts read this slice. */
export function useStoreCounts() {
  const api = useApi()
  return useQuery({ queryKey: storeKeys.catalog({}), queryFn: () => api.store.catalog(), ...CLOUD_READ_RETRY })
}

/**
 * The grid's catalog page. An empty `query` stays out of the request's query
 * string (the client drops unset fields), and a filter change keeps the
 * previous page visible instead of flashing skeletons back (the first load
 * still shows the six-card skeleton via `isPending`).
 */
export function useStoreCatalog(filter: StoreCatalogFilter) {
  const api = useApi()
  return useQuery({
    queryKey: storeKeys.catalog(filter),
    queryFn: () =>
      api.store.catalog({
        query: filter.query === undefined || filter.query === '' ? undefined : filter.query,
        kind: filter.kind,
      }),
    placeholderData: keepPreviousData,
    ...CLOUD_READ_RETRY,
  })
}

/** The local install ledger (specs/store R13: uninstalling only touches it). */
export function useStoreInstalled() {
  const api = useApi()
  return useQuery({ queryKey: storeKeys.installed(), queryFn: () => api.store.installed() })
}

/** Per-package update candidates (specs/store R11). */
export function useStoreUpdates() {
  const api = useApi()
  return useQuery({ queryKey: storeKeys.updates(), queryFn: () => api.store.check(), ...CLOUD_READ_RETRY })
}

/**
 * The `store.changed` tap: any install / update / uninstall (from here or
 * from another surface) invalidates the whole store tree once. Tests inject
 * a fake pump through `connect`; production rides the app-wide global stream.
 */
export function useStoreChangedEvents(connect: EventStreamConnect | undefined): void {
  const queryClient = useQueryClient()
  useGlobalEvents(
    (event: Event) => {
      if (event.type !== 'store.changed') return
      void queryClient.invalidateQueries({ queryKey: storeKeys.all })
    },
    { connect },
  )
}
