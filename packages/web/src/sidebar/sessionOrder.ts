/*
 * The sidebar's drag-reorder persistence (card W-F, specs/web R163 · E286,
 * specs/http R46, specs/session R26): the order arithmetic over the scoped
 * source list and the PATCH mutation hook.
 *
 * A drop inserts the dragged session at an index of its SOURCE LIST (same
 * project group AND same pinned state — the drag machinery never produces
 * candidates outside it). The new `order` is the midpoint of the two
 * neighbouring rows' `order`; at the list ends the neighbour's value moves
 * ±1000; an all-never-ordered list gives the target slot value
 * (index + 1) * 1000. Mixed edges (one side ordered, one never) extend the
 * midpoint by half a step (±500) so the row lands in the ordered tier next to
 * its ordered neighbour — R163 sorts `order`-bearing sessions ahead of the
 * never-ordered ones.
 *
 * The PATCH is ONE `api.sessions.updateSession(id, { order })` (specs/http
 * R46): the value folds into the sessions list cache OPTIMISTICALLY (the
 * three-tier sort re-orders the bar immediately), a failure restores the
 * snapshot and toasts the existing `app.settings.chat.saveFailed` copy, and
 * the settle invalidates the list — the `useSessionActions` discipline
 * (chat/session/queries.ts). Bare chrome (previews, tests without the
 * provider stack) degrades to a no-op, exactly like the preview fetch seam
 * (`useOptionalApi`); the optional query-client/toast readers below follow
 * the same tolerance.
 */
import { useContext, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { QueryClient, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@infinia/v2-ui'
import type { SessionList } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'
import { SESSIONS_QUERY_KEY } from '../chat/session/queries.js'

/** One candidate of a scoped source list: the row's id and its sort key. */
export interface OrderRow {
  readonly id: string
  readonly order: number | undefined
}

/** Half of the ±1000 edge step — the mixed-edge midpoint extension. */
const HALF_STEP = 500
/** The edge step R163 pins for the list ends. */
export const ORDER_EDGE_STEP = 1000

/**
 * The `order` value for inserting at `insertionIndex` of `candidates` — the
 * scoped source list WITHOUT the dragged row, in its current visual order.
 * The card's rules, in the three-tier list's own order: two ordered
 * neighbours midpoint; a missing/unordered neighbour at an ordered edge moves
 * that neighbour's value ±1000; unordered neighbours half a step (±500) from
 * the ordered one beside them; BOTH neighbours lacking `order` is R163's
 * "(index + 1) * 1000" slot value — which per the card applies to an
 * ALL-never-ordered list, while a drop into the unordered TAIL of a mixed
 * list makes the row the ordered tier's last row (lastOrdered + 1000), the
 * only slot the three-tier sort can keep under the drop point.
 */
export function computeInsertionOrder(candidates: readonly OrderRow[], insertionIndex: number): number {
  const above = candidates[insertionIndex - 1]
  const below = candidates[insertionIndex]
  if ((above?.order ?? undefined) === undefined && (below?.order ?? undefined) === undefined) {
    let lastOrdered: number | undefined
    for (const candidate of candidates) {
      if (candidate.order !== undefined) lastOrdered = candidate.order
    }
    if (lastOrdered !== undefined) return lastOrdered + ORDER_EDGE_STEP
    return (insertionIndex + 1) * ORDER_EDGE_STEP
  }
  if (above === undefined) return (below?.order ?? 0) - ORDER_EDGE_STEP
  if (below === undefined) return (above.order ?? 0) + ORDER_EDGE_STEP
  if (above.order !== undefined && below.order !== undefined) return (above.order + below.order) / 2
  if (above.order !== undefined) return above.order + HALF_STEP
  return (below.order ?? 0) - HALF_STEP
}

/** `useQueryClient` without the throw: null in bare chrome (no provider). */
function useOptionalQueryClient(): QueryClient | null {
  try {
    return useQueryClient()
  } catch {
    return null
  }
}

/** `useToast` without the throw: null in bare chrome (no ToastHost). */
function useOptionalToast(): ReturnType<typeof useToast> | null {
  try {
    return useToast()
  } catch {
    return null
  }
}

export interface SessionReorder {
  /**
   * One optimistic PATCH: fold `order` into the sessions list cache, revert
   * it and toast the save-failure copy when the PATCH fails, invalidate the
   * list on settle. A no-op without the provider stack.
   */
  reorder(sessionId: string, order: number): void
}

/**
 * The sidebar's reorder mutation (the established sidebar seam: the PATCH
 * lives beside the sidebar's domain logic, not in ChatPage).
 */
export function useSessionReorder(): SessionReorder {
  const api = useOptionalApi()
  const queryClient = useOptionalQueryClient()
  const toast = useOptionalToast()
  const { t } = useTranslation()
  return useMemo<SessionReorder>(
    () => ({
      reorder: (sessionId, order) => {
        if (api === null || queryClient === null) return
        const previous = queryClient.getQueryData<SessionList>(SESSIONS_QUERY_KEY)
        if (previous !== undefined) {
          // Optimistic fold: the three-tier sort re-orders the bar at once.
          queryClient.setQueryData<SessionList>(SESSIONS_QUERY_KEY, {
            ...previous,
            items: previous.items.map((session) =>
              session.id === sessionId ? { ...session, order } : session,
            ),
          })
        }
        api.sessions
          .updateSession(sessionId, { order })
          .catch(() => {
            // R163: a failed PATCH leaves the visual order unchanged —
            // restore the snapshot, toast the existing save-failure copy.
            if (previous !== undefined) queryClient.setQueryData(SESSIONS_QUERY_KEY, previous)
            toast?.error(t('app.settings.chat.saveFailed'))
          })
          .finally(() => {
            // The settle discipline of useSessionActions: refetch the truth.
            void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
          })
      },
    }),
    [api, queryClient, toast, t],
  )
}
