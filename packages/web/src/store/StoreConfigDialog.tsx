/*
 * The store settings dialog (specs/web R136, E254 — card R10.23): the gear
 * button's surface over the shared StoreConfigFields. Opening reads the
 * current config once for the draft and the save baseline; 取消 closes
 * without a request, 保存 sends only what changed — `unchanged` closes
 * without a request, `saved` triggers one POST /store/refresh (R136) and
 * invalidates the catalog before closing, `refused` stays open with the
 * shared component's per-field errors. The server's English message never
 * reaches the page.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { StoreConfig } from '@infinia/v2-protocol'
import { Dialog, DialogContent, DialogTitle } from '@infinia/v2-ui'

import { useApi } from '../chat/session/api.js'
import { StoreConfigFields, draftOf, useSaveStoreConfig, type StoreConfigDraft } from './config/StoreConfigFields.js'
import { storeKeys } from './queries.js'

const CANCEL_CLASS =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60'
const SAVE_CLASS =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-[color:var(--accent)] px-3 ' +
  'text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60'

export function StoreConfigDialog({ onClose }: { onClose: () => void }): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const queryClient = useQueryClient()
  const { errors, saving, save } = useSaveStoreConfig()
  const [draft, setDraft] = useState<StoreConfigDraft | null>(null)
  const [current, setCurrent] = useState<StoreConfig | null>(null)
  // onClose changes identity across renders; keep the close paths stable so
  // the config read runs exactly once per open.
  const closedRef = useRef(onClose)
  useEffect(() => {
    closedRef.current = onClose
  })

  useEffect(() => {
    let active = true
    api.store
      .getConfig()
      .then((config) => {
        if (!active) return
        setCurrent(config)
        setDraft(draftOf(config))
      })
      .catch(() => {
        // The config route has no coded failures; a dead server leaves
        // nothing to edit, so the dialog closes back onto the page.
        if (active) closedRef.current()
      })
    return () => {
      active = false
    }
  }, [api])

  const saveDraft = useCallback(async (): Promise<void> => {
    if (draft === null || current === null) return
    const result = await save(draft, current)
    if (result.kind === 'refused') return
    if (result.kind === 'saved') {
      // R136: a saved config triggers one refresh; its failure is not fatal —
      // the next catalog read re-checks upstream anyway (specs/store R6).
      try {
        await api.store.refresh()
      } catch {
        // Upstream stays broken; the catalog surfaces its own coded state.
      }
      void queryClient.invalidateQueries({ queryKey: storeKeys.all })
    }
    closedRef.current()
  }, [api, current, draft, queryClient, save])

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) closedRef.current()
      }}
    >
      <DialogContent
        data-part="store-config-dialog"
        aria-label={t('app.storeConfig.title')}
        aria-describedby={undefined}
        showCloseButton={false}
        className="flex max-h-[90vh] w-full max-w-lg flex-col gap-0 overflow-hidden rounded-3xl border border-[color:var(--border)] bg-[color:var(--bg)] p-0 sm:max-w-lg"
      >
        <DialogTitle className="sr-only">{t('app.storeConfig.title')}</DialogTitle>
        <div className="flex flex-none px-5 pb-4 pt-5">
          <span
            data-part="store-config-title"
            className="text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]"
          >
            {t('app.storeConfig.title')}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {draft === null ? (
            <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.store.config.loading')}</p>
          ) : (
            <StoreConfigFields value={draft} onChange={setDraft} errors={errors} disabled={saving} />
          )}
        </div>
        <div className="flex flex-none items-center justify-end gap-2 border-t border-[color:var(--border)] px-5 py-3">
          <button
            type="button"
            data-part="store-config-cancel"
            onClick={() => closedRef.current()}
            disabled={saving}
            className={CANCEL_CLASS}
          >
            {t('app.store.config.cancel')}
          </button>
          <button
            type="button"
            data-part="store-config-save"
            onClick={() => void saveDraft()}
            disabled={saving || draft === null}
            className={SAVE_CLASS}
          >
            {t('app.store.config.save')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
