/*
 * The store detail dialog and the two-step install confirm panel (specs/web
 * R132, E250 — card R10.23). Opening with `confirmFirst` (the 安装 / 更新
 * pill, the installed row's 更新, or the 从文件安装 flow) fires the preview
 * request without `confirm` immediately and swaps the body for the confirm
 * panel; only 确认安装 / 确认更新 sends `confirm: true`. A 201 on the
 * preview call (no preview step) is treated as installed right away
 * (specs/store R9). Failures keep the dialog open and name the error code
 * through i18n — the server's English message never reaches the page.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type {
  InstallPreview,
  InstalledRecord,
  LocalInspection,
  Permission,
  StoreEntry,
} from '@infinia/v2-protocol'
import { Dialog, DialogContent, DialogTitle, useToast } from '@infinia/v2-ui'

import { useApi } from '../chat/session/api.js'
import { storeErrorCodeOf, storeErrorTextOfCode } from './errors.js'
import { SpinnerIcon } from './icons.js'
import { formatCount, formatDate, isPaid } from './model.js'
import { storeKeys } from './queries.js'
import { ConfirmPanel, EntrySections } from './StoreDetailSections.js'

/** The emoji base at 48px with 16px corners (R132's header). */
function EmojiBase({ emoji }: { emoji: string | null }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[color:var(--bg-subtle)] text-[24px]"
    >
      {emoji ?? '🧩'}
    </span>
  )
}

const TAG_CLASS = 'shrink-0 rounded-md bg-[color:var(--bg-muted)] px-1.5 py-0.5 text-xs text-[color:var(--text-2)]'
const PRIMARY_CLASS =
  'inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[color:var(--accent)] px-3 ' +
  'text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60'
const GHOST_CLASS =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** What the dialog was asked to show: a catalog entry or a local file. */
export type StoreDetailTarget =
  | {
      readonly kind: 'store'
      readonly packageId: string
      /** The version to install; `latest` for installed-row updates. */
      readonly version: string
      /** The catalog entry for the four view sections; null → confirm only. */
      readonly entry: StoreEntry | null
      /** The header button's state before the confirm step opens. */
      readonly action: 'install' | 'update' | 'installed' | 'local'
    }
  | { readonly kind: 'local'; readonly path: string }

export interface StoreDetailRequest {
  readonly target: StoreDetailTarget
  /** Open straight into the confirm panel (安装 / 更新 / 从文件安装). */
  readonly confirmFirst: boolean
}

export function StoreDetail({ request, onClosed }: { request: StoreDetailRequest; onClosed: () => void }): ReactNode {
  const { t, i18n } = useTranslation()
  const api = useApi()
  const toast = useToast()
  const queryClient = useQueryClient()
  const language = i18n.language
  const target = request.target

  const [mode, setMode] = useState<'view' | 'confirm'>(request.confirmFirst ? 'confirm' : 'view')
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [inspection, setInspection] = useState<LocalInspection | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(request.confirmFirst)
  const [confirming, setConfirming] = useState(false)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  // The preview's 403 FORBIDDEN_ENTITLEMENT_REQUIRED (specs/store R27): not
  // an error line but the honest paid state — the notice replaces the alert.
  const [entitlementRefused, setEntitlementRefused] = useState(false)
  // onClosed changes identity across renders; the close paths read the ref so
  // the Radix onOpenChange subscription and the effects stay stable.
  const closedRef = useRef(onClosed)
  useEffect(() => {
    closedRef.current = onClosed
  })

  const finishInstalled = useCallback(
    (record: InstalledRecord) => {
      toast.success(t('app.store.toast.installed', { name: record.name }))
      void queryClient.invalidateQueries({ queryKey: storeKeys.all })
      closedRef.current()
    },
    [queryClient, t, toast],
  )

  const loadPreview = useCallback(async (): Promise<void> => {
    setErrorCode(null)
    setEntitlementRefused(false)
    setLoadingPreview(true)
    try {
      if (target.kind === 'store') {
        const result = await api.store.install(target.packageId, target.version, {})
        // A 201 (no preview step) is an immediate install (specs/store R9).
        if ('permissions' in result) setPreview(result)
        else finishInstalled(result)
      } else {
        const result = await api.store.installLocal({ path: target.path })
        if ('path' in result) setInspection(result)
        else finishInstalled(result)
      }
    } catch (error) {
      const code = storeErrorCodeOf(error) ?? 'generic'
      // An unentitled paid package is the expected "cannot purchase yet"
      // state, not a failure line (specs/store R27).
      if (code !== 'FORBIDDEN_ENTITLEMENT_REQUIRED') setErrorCode(code)
      else setEntitlementRefused(true)
    } finally {
      setLoadingPreview(false)
    }
  }, [api, finishInstalled, target])

  // The confirm-first opening (and only that one) fires the preview on mount.
  const confirmFirstRef = useRef(request.confirmFirst)
  useEffect(() => {
    if (!confirmFirstRef.current) return
    confirmFirstRef.current = false
    void loadPreview()
  }, [loadPreview])

  // Paid reservation (specs/store R26/R27 〔2026-12-13 补 · 付费预留〕): a paid
  // entry's preview runs as soon as the dialog opens, because only the
  // preview's `entitled` flag decides between an Install button that can
  // succeed and the honest 付费 state. Once per dialog, never re-fired.
  const paidAutoRef = useRef(false)
  const paid = target.kind === 'store' && (target.entry ?? preview?.entry)?.access?.mode === 'paid'
  useEffect(() => {
    if (paidAutoRef.current) return
    if (target.kind !== 'store' || target.entry?.access?.mode !== 'paid') return
    paidAutoRef.current = true
    void loadPreview()
  }, [loadPreview, target])
  const paidPending = paid && preview === null && !entitlementRefused
  // Either the preview answered entitled:false or the download was refused.
  const paidUnavailable = paid && (entitlementRefused || (preview !== null && !preview.entitled))

  const confirm = useCallback(async (): Promise<void> => {
    setConfirming(true)
    setErrorCode(null)
    try {
      if (target.kind === 'store') {
        const result = await api.store.install(target.packageId, target.version, { confirm: true })
        if ('permissions' in result) setPreview(result)
        else finishInstalled(result)
      } else {
        const result = await api.store.installLocal({ path: target.path, confirm: true })
        if ('path' in result) setInspection(result)
        else finishInstalled(result)
      }
    } catch (error) {
      setErrorCode(storeErrorCodeOf(error) ?? 'generic')
    } finally {
      setConfirming(false)
    }
  }, [api, finishInstalled, target])

  const entry = target.kind === 'store' ? target.entry : null
  const name = target.kind === 'local' ? (inspection?.entry.name ?? '') : (preview?.entry.name ?? entry?.name ?? '')
  const known = target.kind === 'local' ? inspection !== null : entry !== null || preview !== null
  const permissions =
    target.kind === 'local'
      ? (inspection?.entry.permissions ?? [])
      : (preview?.permissions ?? entry?.latest.permissions ?? [])
  const servers =
    target.kind === 'local' ? (inspection?.entry.servers ?? 0) : (preview?.entry.latest.servers ?? entry?.latest.servers ?? 0)
  const skills =
    target.kind === 'local' ? (inspection?.entry.skills ?? 0) : (preview?.entry.latest.skills ?? entry?.latest.skills ?? 0)
  const version =
    target.kind === 'local' ? (inspection?.entry.version ?? '') : (preview?.entry.latest.version ?? entry?.latest.version ?? '')
  const isUpdate = target.kind === 'store' && target.action === 'update'
  const inConfirm = mode === 'confirm'
  const previewReady =
    !loadingPreview && (target.kind === 'local' ? inspection !== null : preview !== null)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closedRef.current()
      }}
    >
      <DialogContent
        data-part="store-detail"
        aria-label={name === '' ? t('app.store.confirm.title') : name}
        aria-describedby={undefined}
        showCloseButton={false}
        className="flex max-h-[90vh] max-w-2xl flex-col gap-0 overflow-hidden rounded-3xl border border-[color:var(--border)] bg-[color:var(--bg)] p-0 sm:max-w-2xl"
      >
        <DialogTitle className="sr-only">{name === '' ? t('app.store.confirm.title') : name}</DialogTitle>
        {!known ? (
          <div className="flex min-h-24 items-center justify-center gap-2 px-5 py-8 text-[color:var(--text-2)]">
            <SpinnerIcon className="h-4 w-4 animate-spin" />
            <span className="text-[length:var(--fs-13)]">{t('app.store.confirm.checking')}</span>
          </div>
        ) : (
          <>
            <div
              data-part="store-detail-header"
              className="flex flex-none items-start gap-3 border-b border-[color:var(--border)] px-5 pb-5 pt-5"
            >
              <EmojiBase emoji={target.kind === 'store' ? (entry?.iconEmoji ?? preview?.entry.iconEmoji ?? null) : null} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-base font-semibold text-[color:var(--text)]">{name}</span>
                    {paid ? (
                      <span className={TAG_CLASS} data-part="store-detail-paid-tag">
                        {t('app.store.action.paid')}
                      </span>
                    ) : null}
                    {servers > 0 ? <span className={TAG_CLASS}>{t('app.store.detail.tag.mcp')}</span> : null}
                    {skills > 0 ? <span className={TAG_CLASS}>{t('app.store.detail.tag.skill')}</span> : null}
                  </div>
                {entry !== null ? (
                  <p className="mt-1 truncate text-[length:var(--fs-13)] text-[color:var(--text-2)]">
                    {t('app.store.detail.meta', {
                      publisher: entry.publisher.name,
                      version: entry.latest.version,
                      downloads: formatCount(entry.downloads, language),
                      date: formatDate(entry.latest.publishedAt, language),
                    })}
                  </p>
                ) : (
                  <p className="mt-1 truncate text-[length:var(--fs-13)] text-[color:var(--text-2)]">v{version}</p>
                )}
              </div>
              {!inConfirm && target.kind === 'store' ? (
                paidUnavailable ? (
                  // No purchase flow exists yet (specs/store R27): an
                  // unentitled paid package gets the honest pill, never an
                  // Install button that cannot succeed.
                  <button
                    type="button"
                    data-part="store-detail-paid"
                    disabled
                    className={`${PRIMARY_CLASS} bg-[color:var(--bg-subtle)] text-[color:var(--text-3)] opacity-100 hover:opacity-100`}
                  >
                    {t('app.store.action.paid')}
                  </button>
                ) : paidPending ? (
                  <button
                    type="button"
                    data-part="store-detail-action"
                    disabled
                    className={`${PRIMARY_CLASS} bg-[color:var(--bg-subtle)] text-[color:var(--text-3)] opacity-100 hover:opacity-100`}
                  >
                    <SpinnerIcon className="h-3.5 w-3.5 animate-spin" />
                  </button>
                ) : target.action === 'install' || target.action === 'update' ? (
                  <button
                    type="button"
                    data-part="store-detail-action"
                    onClick={() => {
                      setMode('confirm')
                      void loadPreview()
                    }}
                    className={PRIMARY_CLASS}
                  >
                    {target.action === 'install' ? t('app.store.action.install') : t('app.store.action.update')}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-part="store-detail-action"
                    disabled
                    className={`${PRIMARY_CLASS} bg-[color:var(--bg-subtle)] text-[color:var(--text-3)] opacity-100 hover:opacity-100`}
                  >
                    {target.action === 'installed' ? t('app.store.action.installed') : t('app.store.action.local')}
                  </button>
                )
              ) : null}
            </div>
            <div data-part="store-detail-body" className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {paidUnavailable ? (
                <p
                  data-part="store-paid-notice"
                  className="mb-4 rounded-xl border border-[color:var(--border)] bg-[color:var(--bg-muted)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]"
                >
                  {t('app.store.detail.paidNotice')}
                </p>
              ) : null}
              {errorCode !== null ? (
                <p
                  role="alert"
                  data-part="store-detail-error"
                  className="mb-4 rounded-xl border border-[color:var(--border)] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
                >
                  {storeErrorTextOfCode(errorCode, t)}
                </p>
              ) : null}
              {inConfirm ? (
                previewReady ? (
                  <ConfirmPanel
                    permissions={permissions}
                    servers={servers}
                    skills={skills}
                    local={target.kind === 'local'}
                  />
                ) : (
                  <div className="flex min-h-24 items-center justify-center gap-2 text-[color:var(--text-2)]">
                    <SpinnerIcon className="h-4 w-4 animate-spin" />
                    <span className="text-[length:var(--fs-13)]">{t('app.store.confirm.checking')}</span>
                  </div>
                )
              ) : entry !== null ? (
                <EntrySections entry={entry} language={language} />
              ) : null}
            </div>
            <div className="flex flex-none items-center justify-between gap-3 border-t border-[color:var(--border)] px-5 py-3">
              <p className="min-w-0 truncate text-xs text-[color:var(--text-3)]">
                {target.kind === 'local' ? t('app.store.source.local') : t('app.store.source.store')}
              </p>
              <div className="flex flex-none items-center gap-2">
                {inConfirm ? (
                  <>
                    <button
                      type="button"
                      data-part="store-confirm-cancel"
                      onClick={() => {
                        // Cancelling a confirm-first open (row update, local
                        // file) leaves nothing to view — the dialog closes.
                        if (entry === null) closedRef.current()
                        else setMode('view')
                      }}
                      className={GHOST_CLASS}
                    >
                      {t('app.store.confirm.cancel')}
                    </button>
                    <button
                      type="button"
                      data-part="store-confirm-install"
                      disabled={confirming || !previewReady}
                      onClick={() => void confirm()}
                      className={PRIMARY_CLASS}
                    >
                      {confirming ? <SpinnerIcon className="h-3.5 w-3.5 animate-spin" /> : null}
                      {isUpdate ? t('app.store.confirm.update') : t('app.store.confirm.install')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-part="store-detail-close"
                    onClick={() => closedRef.current()}
                    className={GHOST_CLASS}
                  >
                    {t('app.store.detail.close')}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
