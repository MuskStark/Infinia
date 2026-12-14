import { AccountSchema, PublisherPackageListSchema, PublisherPackageSchema, type PublisherPackage } from '@infinia/v2-protocol'
import { Fragment, useEffect, useState } from 'react'

import { Button, IconBase, Notice, Spinner, Tag } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { ApiError, api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { formatBytes, formatDate, formatNumber } from '../../lib/format.js'
import { useSite } from '../../lib/site.js'
import { useRemote } from '../../lib/useRemote.js'
import { AccountCard } from './AccountCard.js'
import { latestVersionOf } from './model.js'
import { PackageForm } from './PackageForm.js'
import { UploadForm } from './UploadForm.js'

/** The label and colour of each cloud package status (specs/website R21). */
const STATUS: Record<PublisherPackage['status'], { key: keyof Messages; tone: 'muted' | 'success' | 'danger' }> = {
  draft: { key: 'account.developer.status.draft', tone: 'muted' },
  published: { key: 'account.developer.status.published', tone: 'success' },
  suspended: { key: 'account.developer.status.suspended', tone: 'danger' },
}

type RowAction = 'publish' | 'unpublish' | 'yank' | 'unyank'

/** Whether the package has a version the cloud would list — the cloud's own rule for publishing. */
function hasListedVersion(pkg: PublisherPackage): boolean {
  return pkg.versions.some((version) => !version.yanked)
}

/**
 * The row-end control left of "upload new version" (R21 as revised on
 * 2026-12-12): unpublish while listed, publish while a draft — disabled
 * for a draft without an unyanked version or one the cloud refused as
 * empty — and nothing while suspended (an administrator decision).
 */
function publishControlOf(
  pkg: PublisherPackage,
  blocked: string[],
): { action: 'publish' | 'unpublish'; key: keyof Messages; disabled: boolean } | null {
  if (pkg.status === 'published') {
    return { action: 'unpublish', key: 'account.developer.action.unpublish', disabled: false }
  }
  if (pkg.status === 'draft') {
    return {
      action: 'publish',
      key: 'account.developer.action.publish',
      disabled: !hasListedVersion(pkg) || blocked.includes(pkg.id),
    }
  }
  return null
}

/** The row's icon when the package has no emoji: the first character of its name (never an empty base). */
function nameInitialOf(name: string): string {
  return Array.from(name.trim())[0] ?? ''
}

/** The explanatory line under a row, when its state needs one. */
function rowNoteKeyOf(pkg: PublisherPackage, blocked: string[]): keyof Messages | null {
  if (pkg.status === 'suspended') return 'account.developer.note.suspended'
  if (pkg.status === 'draft' && (!hasListedVersion(pkg) || blocked.includes(pkg.id))) {
    return 'account.developer.note.empty'
  }
  return null
}

/**
 * The developer card (specs/website R20–R21): before publishing is enabled
 * a single explanation with the enable button; after it, the publisher's
 * package table with the create, upload, publish and version forms.
 */
export function DeveloperCard() {
  const { t } = useI18n()
  const { account } = useSite()
  if (account === null) return null
  return (
    <AccountCard title={t('account.card.developer')}>{account.isPublisher ? <PublisherPanel /> : <EnablePanel />}</AccountCard>
  )
}

/** The pre-publisher state: one paragraph and the enable action. */
function EnablePanel() {
  const { t } = useI18n()
  const { setAccount } = useSite()
  const [busy, setBusy] = useState(false)
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  async function enable(): Promise<void> {
    setBusy(true)
    setErrorKey(null)
    try {
      setAccount(AccountSchema.parse(await api.post('/api/v1/account/publisher')))
    } catch (error) {
      setErrorKey(errorKeyOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
      <p className="text-sm leading-6 text-[color:var(--text-2)]">{t('account.developer.intro')}</p>
      <div>
        <Button variant="primary" busy={busy} onClick={() => void enable()}>
          {t('account.developer.enable')}
        </Button>
      </div>
    </div>
  )
}

/** The publisher state: the package table plus the create, upload and version forms. */
function PublisherPanel() {
  const { t, language } = useI18n()
  const remote = useRemote(async () => PublisherPackageListSchema.parse(await api.get('/api/v1/store/publisher/packages')), [])
  // The list lives in local state so a created package can join it at once
  // and a row action's answer can replace its row; answers of later loads
  // overwrite it.
  const [items, setItems] = useState<PublisherPackage[] | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [uploadFor, setUploadFor] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [confirmYank, setConfirmYank] = useState<{ pkgId: string; version: string } | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [blockedPublish, setBlockedPublish] = useState<string[]>([])
  const [errorKey, setErrorKey] = useState<keyof Messages | null>(null)

  useEffect(() => {
    if (remote.data !== null) setItems(remote.data.items)
  }, [remote.data])

  const packages = items ?? remote.data?.items ?? []
  const loaded = items !== null || remote.data !== null
  const uploadTarget = uploadFor === null ? undefined : packages.find((pkg) => pkg.id === uploadFor)

  function handleCreated(pkg: PublisherPackage): void {
    setItems((current) => [...(current ?? remote.data?.items ?? []), pkg])
    setCreating(false)
  }

  /** The edit form's answer replaces its row; the same swap as a row action. */
  function handleSaved(pkg: PublisherPackage): void {
    setItems((current) => (current ?? remote.data?.items ?? []).map((item) => (item.id === pkg.id ? pkg : item)))
    setEditing(null)
  }

  // The three in-card forms are mutually exclusive (R21 revision): opening
  // one closes the other two.
  function toggleCreate(): void {
    setEditing(null)
    setUploadFor(null)
    setCreating((value) => !value)
  }

  function toggleEdit(pkgId: string): void {
    setCreating(false)
    setUploadFor(null)
    setEditing((current) => (current === pkgId ? null : pkgId))
  }

  function toggleUpload(pkgId: string): void {
    setCreating(false)
    setEditing(null)
    setUploadFor((current) => (current === pkgId ? null : pkgId))
  }

  /**
   * One row action (R21 revision). The answer replaces the row, which also
   * refreshes the open version list. `UNPROCESSABLE_PACKAGE_EMPTY` keeps
   * the publish button of that package disabled with its note.
   */
  async function runAction(pkg: PublisherPackage, action: RowAction, version: string | undefined): Promise<void> {
    const target = action === 'publish' || action === 'unpublish' ? `${pkg.id}/${action}` : `${pkg.id}/versions/${version}/${action}`
    setPending(`${action}:${pkg.id}:${version ?? ''}`)
    setErrorKey(null)
    try {
      const parsed = PublisherPackageSchema.parse(await api.post(`/api/v1/store/publisher/packages/${target}`))
      setItems((current) => (current ?? remote.data?.items ?? []).map((item) => (item.id === pkg.id ? parsed : item)))
    } catch (error) {
      setErrorKey(errorKeyOf(error))
      if (error instanceof ApiError && error.code === 'UNPROCESSABLE_PACKAGE_EMPTY') {
        setBlockedPublish((current) => (current.includes(pkg.id) ? current : [...current, pkg.id]))
      }
    } finally {
      setPending(null)
    }
  }

  function toggleVersions(pkgId: string): void {
    setConfirmYank(null)
    setExpanded((current) => (current === pkgId ? null : pkgId))
  }

  return (
    <div className="flex flex-col gap-4">
      {errorKey !== null && <Notice kind="error">{t(errorKey)}</Notice>}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-semibold text-[color:var(--text)]">{t('account.developer.myPackages')}</h3>
        <Button variant="secondary" aria-expanded={creating} onClick={toggleCreate}>
          {t('account.developer.newPackage')}
        </Button>
      </div>
      {creating && <PackageForm mode="create" onCreated={handleCreated} />}
      {!loaded && remote.status === 'loading' ? (
        <div className="flex items-center gap-2 text-sm text-[color:var(--text-2)]">
          <Spinner />
          {t('common.loading')}
        </div>
      ) : !loaded && remote.status === 'failed' ? (
        <Notice kind="error" action={<Button variant="text" onClick={remote.retry}>{t('account.retry')}</Button>}>
          {t(errorKeyOf(remote.error))}
        </Notice>
      ) : packages.length === 0 ? (
        <p className="text-sm leading-6 text-[color:var(--text-2)]">{t('account.developer.empty')}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[13px] text-[color:var(--text-3)]">
              <th className="py-2 pr-3 font-medium" />
              <th className="py-2 pr-3 font-medium">{t('account.developer.col.name')}</th>
              <th className="py-2 pr-3 font-medium">{t('account.developer.col.status')}</th>
              <th className="py-2 pr-3 font-medium">{t('account.developer.col.latestVersion')}</th>
              <th className="py-2 pr-3 font-medium">{t('account.developer.col.downloads')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {packages.map((pkg) => {
              const latest = latestVersionOf(pkg)
              const status = STATUS[pkg.status]
              const publish = publishControlOf(pkg, blockedPublish)
              const note = rowNoteKeyOf(pkg, blockedPublish)
              const versionsOpen = expanded === pkg.id
              return (
                <Fragment key={pkg.id}>
                  <tr className="border-t border-[color:var(--border)]">
                    <td className="py-2.5 pr-3">
                      <IconBase size={40} className="bg-[color:var(--bg-subtle)]">
                        {pkg.iconEmoji ?? <span className="text-[15px] font-medium text-[color:var(--text-2)]">{nameInitialOf(pkg.name)}</span>}
                      </IconBase>
                    </td>
                    <td className="py-2.5 pr-3 text-[color:var(--text)]">{pkg.name}</td>
                    <td className="py-2.5 pr-3">
                      <Tag tone={status.tone}>{t(status.key)}</Tag>
                    </td>
                    <td className="py-2.5 pr-3 text-[color:var(--text-2)]">
                      {latest === null ? t('account.developer.noVersion') : latest.version}
                    </td>
                    <td className="py-2.5 pr-3 text-[color:var(--text-2)]">{formatNumber(pkg.downloads, language)}</td>
                    <td className="py-2.5 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        <Button variant="text" aria-expanded={editing === pkg.id} onClick={() => toggleEdit(pkg.id)}>
                          {t('account.developer.action.edit')}
                        </Button>
                        {publish !== null && (
                          <Button
                            variant="text"
                            busy={pending === `${publish.action}:${pkg.id}:`}
                            disabled={publish.disabled}
                            onClick={() => void runAction(pkg, publish.action, undefined)}
                          >
                            {t(publish.key)}
                          </Button>
                        )}
                        <Button variant="text" aria-expanded={versionsOpen} onClick={() => toggleVersions(pkg.id)}>
                          {t('account.developer.action.versions')}
                        </Button>
                        <Button
                          variant="text"
                          aria-expanded={uploadFor === pkg.id}
                          onClick={() => toggleUpload(pkg.id)}
                        >
                          {t('account.developer.uploadNewVersion')}
                        </Button>
                      </span>
                    </td>
                  </tr>
                  {note !== null && (
                    <tr>
                      <td colSpan={6} className="pb-3 pt-0 text-[13px] leading-5 text-[color:var(--text-3)]">
                        {t(note)}
                      </td>
                    </tr>
                  )}
                  {editing === pkg.id && (
                    <tr>
                      <td colSpan={6} className="pb-3">
                        <PackageForm
                          mode="edit"
                          initial={pkg}
                          onSaved={handleSaved}
                          onCancel={() => setEditing(null)}
                          onError={(error) => setErrorKey(errorKeyOf(error))}
                        />
                      </td>
                    </tr>
                  )}
                  {versionsOpen && (
                    <tr>
                      <td colSpan={6} className="pb-3">
                        <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--bg-subtle)] p-3">
                          {confirmYank !== null && confirmYank.pkgId === pkg.id ? (
                            <div className="flex flex-wrap items-center gap-3">
                              <p className="text-[13px] leading-5 text-[color:var(--text)]">
                                {t('account.developer.yankConfirm', { version: confirmYank.version })}
                              </p>
                              <span className="ms-auto flex items-center gap-2">
                                <Button variant="secondary" onClick={() => setConfirmYank(null)}>
                                  {t('account.developer.action.cancel')}
                                </Button>
                                <Button
                                  variant="primary"
                                  busy={pending === `yank:${pkg.id}:${confirmYank.version}`}
                                  onClick={() => {
                                    const target = confirmYank
                                    setConfirmYank(null)
                                    void runAction(pkg, 'yank', target.version)
                                  }}
                                >
                                  {t('account.developer.action.yank')}
                                </Button>
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-col">
                              {pkg.versions.map((entry) => (
                                <div key={entry.version} className="flex flex-col gap-1 border-t border-[color:var(--border)] py-2 first:border-t-0 first:pt-0">
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="font-medium text-[color:var(--text)]">{entry.version}</span>
                                    <span className="text-[13px] text-[color:var(--text-3)]">{formatDate(entry.createdAt, language)}</span>
                                    <span className="text-[13px] text-[color:var(--text-3)]">{formatBytes(entry.size, language)}</span>
                                    {entry.yanked ? <Tag tone="muted">{t('account.developer.status.yanked')}</Tag> : null}
                                    <span className="ms-auto">
                                      {entry.yanked ? (
                                        <Button
                                          variant="text"
                                          busy={pending === `unyank:${pkg.id}:${entry.version}`}
                                          onClick={() => void runAction(pkg, 'unyank', entry.version)}
                                        >
                                          {t('account.developer.action.unyank')}
                                        </Button>
                                      ) : (
                                        <Button
                                          variant="textDanger"
                                          busy={pending === `yank:${pkg.id}:${entry.version}`}
                                          onClick={() => setConfirmYank({ pkgId: pkg.id, version: entry.version })}
                                        >
                                          {t('account.developer.action.yank')}
                                        </Button>
                                      )}
                                    </span>
                                  </div>
                                  {entry.changelog !== null && (
                                    <p className="text-[13px] leading-5 text-[color:var(--text-2)]">{entry.changelog}</p>
                                  )}
                                </div>
                              ))}
                              {pkg.versions.length === 0 && (
                                <p className="text-[13px] leading-5 text-[color:var(--text-3)]">{t('account.developer.note.empty')}</p>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      {uploadTarget !== undefined && <UploadForm pkg={uploadTarget} onUploaded={remote.retry} />}
    </div>
  )
}
