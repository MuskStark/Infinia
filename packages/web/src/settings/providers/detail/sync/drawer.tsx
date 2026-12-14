// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: ported from upstream `ProviderSettings/ModelList/ModelListSyncDrawer.tsx` + `useModelListSyncView.ts` — the upstream searchable manage drawer (bulk add/remove over a virtualized grouped list, stale-model cleanup, retry chip) became the R66 preview drawer: the pull preview comes from `POST …/models/sync/preview` (S-15 R49), the selection rides the checkbox rows of `panel.tsx`, and apply is our own sync route with the `{add,keep}` selection; the data flow moved to the injected Api + TanStack Query, icons drawn locally, tokens per PORT-PLAN §5.
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { ModelList, ModelSyncPreview, Provider } from '@infinia/v2-protocol'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  Spinner,
  useToast,
} from '@infinia/v2-ui'

import { describeError } from '../../../../setup/common.js'
import { ACTION_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '../../../controls.js'
import { SyncPreviewPanel } from './panel.js'

export interface SyncDrawerProps {
  provider: Provider
  /** Api seam; `null` keeps the drawer inert (the pane is dimmed already). */
  api: Api | null
  open: boolean
  onClose(): void
  /** Called with the applied sync response so the page refreshes its caches. */
  onApplied(list: ModelList): void
}

/** The preview cache slot — one provider's last pull preview (R58 key style). */
export const SYNC_PREVIEW_QUERY_KEY = (providerId: string): readonly unknown[] => [
  'providers',
  'list',
  providerId,
  'sync-preview',
]

const BODY_CLASS = 'flex min-w-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-2'
const LOADING_CLASS = 'flex flex-1 items-center justify-center gap-2 py-10 text-[length:var(--fs-13)] text-[color:var(--text-3)]'
const ERROR_CLASS = 'text-[length:var(--fs-13)] text-[color:var(--danger)]'
const HINT_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'
const FOOTER_ROW_CLASS = 'mt-1 flex items-center justify-end gap-2'

/**
 * The sync-preview drawer (specs/web R66, card C9): opening it pulls the
 * upstream↔stored diff without persisting, the user picks the 新增 rows to
 * write and the 保留 rows to keep, and 应用 sends the selection to
 * `POST …/models/sync` (`{add, keep}` — S-15 R49). A failed preview or apply
 * renders the raw message inline with the manual-add hint and a retry; the
 * drawer stays open so the selection survives.
 */
export function SyncDrawer({ provider, api, open, onClose, onApplied }: SyncDrawerProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const [selectedAddedIds, setSelectedAddedIds] = useState<ReadonlySet<string>>(new Set())
  const [selectedMissingIds, setSelectedMissingIds] = useState<ReadonlySet<string>>(new Set())
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)

  const previewQuery = useQuery<ModelSyncPreview, ApiError>({
    queryKey: SYNC_PREVIEW_QUERY_KEY(provider.id),
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('SyncDrawer requires an ApiProvider above the component.')
      }
      return api.providers.previewProviderModelsSync(provider.id, { signal })
    },
    enabled: open && api !== null,
    // R66 gives the drawer its own explicit 重试 button — no silent auto-retry
    // racing it (a failing preview renders the error state immediately).
    retry: false,
  })
  const preview = previewQuery.data

  // Every fresh preview resets the selection to the R66 defaults: all added
  // rows checked, all missing rows checked (= keep them all locally).
  useEffect(() => {
    if (preview === undefined) return
    setSelectedAddedIds(new Set(preview.added.map((model) => model.id)))
    setSelectedMissingIds(new Set(preview.missing.map((model) => model.id)))
    setApplyError(null)
  }, [preview])

  // Reopening clears the stale state while the refetch is in flight.
  useEffect(() => {
    if (!open) return
    setApplying(false)
    setApplyError(null)
  }, [open, provider.id])

  const toggleAdded = (modelId: string, selected: boolean): void => {
    setSelectedAddedIds((current) => {
      const next = new Set(current)
      if (selected) next.add(modelId)
      else next.delete(modelId)
      return next
    })
  }

  const toggleMissing = (modelId: string, selected: boolean): void => {
    setSelectedMissingIds((current) => {
      const next = new Set(current)
      if (selected) next.add(modelId)
      else next.delete(modelId)
      return next
    })
  }

  /** 新增 selected + 保留 unchecked (= dropped) — the changes apply will make. */
  const changeCount =
    preview === undefined
      ? 0
      : selectedAddedIds.size + preview.missing.filter((model) => !selectedMissingIds.has(model.id)).length

  const apply = (): void => {
    if (api === null || applying || preview === undefined || changeCount === 0) return
    setApplying(true)
    setApplyError(null)
    api.providers
      .syncProviderModels(provider.id, { add: [...selectedAddedIds], keep: [...selectedMissingIds] })
      .then((list) => {
        toast.success(t('app.providers.sync.applied'))
        onApplied(list)
        onClose()
      })
      .catch((error: unknown) => {
        // The drawer stays open with the selection so the user can retry.
        setApplyError(describeError(error))
      })
      .finally(() => {
        setApplying(false)
      })
  }

  const previewError = previewQuery.isError ? describeError(previewQuery.error) : null
  const inlineError = previewError ?? applyError

  return (
    <Drawer
      open={open}
      direction="right"
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DrawerContent data-part="provider-sync-drawer">
        <DrawerHeader>
          <DrawerTitle>{t('app.providers.sync.title')}</DrawerTitle>
          <DrawerDescription className="text-[length:var(--fs-13)]">
            {provider.name} · {provider.id}
          </DrawerDescription>
        </DrawerHeader>
        <div className={BODY_CLASS} data-part="sync-body">
          {previewQuery.isPending && open ? (
            <p className={LOADING_CLASS}>
              <Spinner text={t('app.providers.sync.loading')} />
            </p>
          ) : previewError !== null ? (
            <>
              <p data-part="provider-sync-failed" className={ERROR_CLASS}>
                {t('app.setup.model.loadFailed', { message: previewError })}
              </p>
              <p data-part="sync-manual-hint" className={HINT_CLASS}>
                {t('app.providers.sync.manualHint')}
              </p>
              <button
                type="button"
                data-part="sync-retry"
                disabled={previewQuery.isFetching}
                onClick={() => {
                  void previewQuery.refetch()
                }}
                className={`${ACTION_BUTTON_CLASS} self-start`}
              >
                {t('app.providers.sync.retry')}
              </button>
            </>
          ) : preview !== undefined ? (
            <SyncPreviewPanel
              preview={preview}
              selectedAddedIds={selectedAddedIds}
              selectedMissingIds={selectedMissingIds}
              applying={applying}
              onToggleAdded={toggleAdded}
              onToggleMissing={toggleMissing}
            />
          ) : null}
          {applyError !== null ? (
            <>
              <p data-part="provider-sync-failed" className={ERROR_CLASS}>
                {t('app.setup.model.loadFailed', { message: applyError })}
              </p>
              <button type="button" data-part="sync-retry" disabled={applying} onClick={apply} className={`${ACTION_BUTTON_CLASS} self-start`}>
                {t('app.providers.sync.retry')}
              </button>
            </>
          ) : null}
        </div>
        <DrawerFooter>
          <div className={FOOTER_ROW_CLASS}>
            <button
              type="button"
              data-part="sync-cancel"
              disabled={applying}
              onClick={onClose}
              className={ACTION_BUTTON_CLASS}
            >
              {t('app.providers.sync.cancel')}
            </button>
            {/* R66: the error state has no 应用 — only the error line, the
                manual hint and 重试. */}
            {previewError === null ? (
            <button
              type="button"
              data-part="sync-apply"
              disabled={applying || preview === undefined || changeCount === 0}
              onClick={apply}
              className={PRIMARY_BUTTON_CLASS}
            >
              {applying ? t('app.setup.model.syncing') : t('app.providers.sync.apply', { count: changeCount })}
            </button>
            ) : null}
          </div>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
