/*
 * The installed view (specs/web R133, E251 — card R10.22): one row per
 * ledger record with version / contents / install date, the store-vs-local
 * source tag, an 更新 primary button only when the update check has a newer
 * catalog version, and an 卸载 secondary button behind the app confirm
 * dialog (specs/store R13: uninstalling only touches the local ledger).
 * The empty state hands the user back to the catalog with 浏览商店.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { InstalledRecord, UpdateCheck } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import { useApi } from '../chat/session/api.js'
import { storeErrorCodeOf, storeErrorTextOfCode } from './errors.js'
import { PackageIcon } from './icons.js'
import { formatDate } from './model.js'
import { storeKeys } from './queries.js'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

const ROW_CLASS = 'flex items-center gap-3 rounded-2xl border border-[color:var(--border)] p-3'
const SOURCE_TAG_CLASS =
  'rounded-full bg-[color:var(--bg-muted)] px-2 py-[1px] text-xs text-[color:var(--text-2)]'
const UPDATE_CLASS =
  'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full bg-[color:var(--accent)] px-3 text-xs ' +
  'font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60'
const UNINSTALL_CLASS =
  'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full border border-[color:var(--border-strong)] ' +
  'px-3 text-xs font-medium text-[color:var(--danger)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60'

export interface InstalledListProps {
  installed: readonly InstalledRecord[]
  updates: readonly UpdateCheck[]
  language: string
  /** The catalog's emoji of a store package (the ledger carries none); null → the puzzle icon. */
  iconOf: (packageId: string) => string | null
  /** Opens the detail dialog's confirm step for a catalog update. */
  onUpdate: (record: InstalledRecord) => void
  /** Back to the catalog (the empty state's 浏览商店). */
  onBrowse: () => void
}

export function InstalledList({ installed, updates, language, iconOf, onUpdate, onBrowse }: InstalledListProps): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const toast = useToast()
  const dialog = useDialog()
  const queryClient = useQueryClient()
  const [uninstalling, setUninstalling] = useState<string | null>(null)

  if (installed.length === 0) {
    return (
      <div
        data-part="installed-empty"
        className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center"
      >
        <span aria-hidden="true" className="text-[color:var(--text-3)] [&_svg]:h-8 [&_svg]:w-8">
          <PackageIcon />
        </span>
        <p className="text-sm font-medium text-[color:var(--text)]">{t('app.store.installed.empty.title')}</p>
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.store.installed.empty.hint')}</p>
        <button
          type="button"
          data-part="installed-browse"
          onClick={onBrowse}
          className="mt-2 inline-flex h-8 cursor-pointer items-center rounded-lg bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        >
          {t('app.store.installed.empty.browse')}
        </button>
      </div>
    )
  }

  const uninstall = async (record: InstalledRecord): Promise<void> => {
    const confirmed = await dialog.confirm({
      title: t('app.store.uninstall.title', { name: record.name }),
      message: t('app.store.uninstall.message'),
      confirmLabel: t('app.store.uninstall.confirm'),
      cancelLabel: t('app.store.uninstall.cancel'),
      danger: true,
    })
    if (!confirmed) return
    setUninstalling(record.packageId)
    try {
      await api.store.uninstall(record.packageId)
      toast.success(t('app.store.toast.uninstalled', { name: record.name }))
      void queryClient.invalidateQueries({ queryKey: storeKeys.all })
    } catch (error) {
      const code = storeErrorCodeOf(error)
      toast.error(storeErrorTextOfCode(code ?? 'generic', t))
    } finally {
      setUninstalling(null)
    }
  }

  return (
    <div data-part="installed-list" className="flex flex-col gap-2">
      {installed.map((record) => {
        const updatable = updates.some((candidate) => candidate.packageId === record.packageId)
        const segments = [`v${record.version}`]
        if (record.servers.length > 0) {
          segments.push(
            t(record.servers.length === 1 ? 'app.store.installed.servers_one' : 'app.store.installed.servers_other', {
              n: record.servers.length,
            }),
          )
        }
        if (record.skills.length > 0) {
          segments.push(
            t(record.skills.length === 1 ? 'app.store.installed.skills_one' : 'app.store.installed.skills_other', {
              n: record.skills.length,
            }),
          )
        }
        segments.push(t('app.store.installed.installedAt', { date: formatDate(record.installedAt, language) }))
        // A store package shows the emoji the catalog grid shows for it; a
        // local package is not in the catalog and keeps the puzzle icon.
        const emoji = record.source === 'store' ? iconOf(record.packageId) : null
        return (
          <div key={record.packageId} data-part="installed-row" data-package-id={record.packageId} className={ROW_CLASS}>
            {emoji === null ? (
              <span
                aria-hidden="true"
                data-part="installed-icon"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--bg-subtle)] text-[20px] [&_svg]:h-5 [&_svg]:w-5 [&_svg]:text-[color:var(--text-3)]"
              >
                🧩
              </span>
            ) : (
              <span
                aria-hidden="true"
                data-part="installed-icon"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[color:var(--bg-subtle)] text-[20px]"
              >
                {emoji}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">{record.name}</p>
              <p className="mt-0.5 truncate text-[length:var(--fs-13)] text-[color:var(--text-2)]">
                {segments.join(' · ')}
              </p>
            </div>
            <span className={SOURCE_TAG_CLASS}>
              {record.source === 'store'
                ? t('app.store.installed.source.store')
                : t('app.store.installed.source.local')}
            </span>
            {record.source === 'store' && updatable ? (
              <button type="button" data-part="installed-update" onClick={() => onUpdate(record)} className={UPDATE_CLASS}>
                {t('app.store.installed.update')}
              </button>
            ) : null}
            <button
              type="button"
              data-part="installed-uninstall"
              disabled={uninstalling !== null}
              onClick={() => void uninstall(record)}
              className={UNINSTALL_CLASS}
            >
              {t('app.store.installed.uninstall')}
            </button>
          </div>
        )
      })}
    </div>
  )
}
