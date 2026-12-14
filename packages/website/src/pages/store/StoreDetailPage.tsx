import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PackageSearch } from 'lucide-react'

import { StoreEntrySchema, type Permission, type StoreEntry, type StoreEntryVersion } from '@infinia/v2-protocol'

import { useI18n, type Language, type Messages } from '../../i18n/index.js'
import { api } from '../../lib/api.js'
import { errorKeyOf } from '../../lib/errors.js'
import { formatBytes, formatDate } from '../../lib/format.js'
import { Link, useDocumentTitle } from '../../lib/router.js'
import { hasStatus, useRemote } from '../../lib/useRemote.js'
import { Markdown } from '../../lib/markdown.js'
import { Button, Card, Notice, Skeleton, Tag } from '../../components/ui.js'
import { CATEGORY_LABEL_KEYS, isPaidOf, StoreIcon, StoreMetaLine } from './store-shared.js'

/*
 * The plugin detail page (specs/website R16, examples E13, E14): breadcrumb,
 * header with the install button, overview and versions on the left, the
 * attribute table and the how-to-install card on the right. The install
 * button expands a short instructions card and scrolls to it — this version
 * has no deep link into the app.
 */

const PERMISSION_LABEL_KEYS: Record<Permission, keyof Messages> = {
  exec: 'store.permission.exec',
  network: 'store.permission.network',
}

/** One label/value line of the info card (R16): 13px muted label, 14px value. */
function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="shrink-0 text-[13px] text-[color:var(--text-3)]">{label}</span>
      <span className="min-w-0 truncate text-right text-sm text-[color:var(--text)]">{children}</span>
    </div>
  )
}

/** An external link of the info card; always opens in a new tab. */
function ExternalLink({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="truncate text-[color:var(--accent)] hover:underline">
      {url}
    </a>
  )
}

/** The three steps of R16, shared by the how-to-install and the expanded instructions card. */
function InstallSteps() {
  const { t } = useI18n()
  return (
    <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6 text-[color:var(--text-2)]">
      <li>{t('store.install.step1')}</li>
      <li>{t('store.install.step2')}</li>
      <li>{t('store.install.step3')}</li>
    </ol>
  )
}

/** The package id in a code chip. */
function PackageIdChip({ id }: { id: string }) {
  return <code className="rounded-sm bg-[color:var(--bg-muted)] px-1.5 py-0.5 font-[family-name:var(--mono)] text-[0.9em] text-[color:var(--text)]">{id}</code>
}

function DetailSkeleton() {
  return (
    <div className="site-container pt-[72px]">
      <div className="mt-8 flex items-center gap-4">
        <Skeleton className="h-16 w-16 rounded-2xl" />
        <div className="flex-1">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="mt-3 h-4 w-1/2" />
        </div>
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-64 lg:col-span-2" />
        <Skeleton className="h-64" />
      </div>
    </div>
  )
}

function VersionRow({ version, language }: { version: StoreEntryVersion; language: Language }) {
  const { t } = useI18n()
  return (
    <li>
      <div className="flex items-center gap-2">
        <span className="text-[15px] font-semibold text-[color:var(--text)]">{version.version}</span>
        {version.yanked ? <Tag>{t('store.detail.yanked')}</Tag> : null}
        <span className="text-[13px] text-[color:var(--text-3)]">{formatDate(version.publishedAt, language)}</span>
      </div>
      {version.changelog !== null ? <p className="mt-1 text-sm leading-6 text-[color:var(--text-2)]">{version.changelog}</p> : null}
    </li>
  )
}

/** `/store/:id` (specs/website R16): one package of the public catalog. */
export function StoreDetailPage({ id }: { id: string }) {
  const { t, language } = useI18n()
  useDocumentTitle(t('page.title.storeDetail'))
  const [installOpen, setInstallOpen] = useState(false)
  const [scrollTick, setScrollTick] = useState(0)
  const installRef = useRef<HTMLDivElement | null>(null)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<number | null>(null)

  const remote = useRemote<StoreEntry>(async () => {
    const parsed = StoreEntrySchema.safeParse(await api.get(`/api/v1/store/packages/${encodeURIComponent(id)}`))
    if (!parsed.success) throw new Error('invalid store entry')
    return parsed.data
  }, [id])

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
  }, [])

  // Scrolling waits for the expanded card to exist, hence the effect on the tick.
  useEffect(() => {
    if (scrollTick === 0) return
    installRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [scrollTick])

  if (remote.status === 'loading' && remote.data === null) return <DetailSkeleton />
  if (remote.status === 'failed') {
    if (hasStatus(remote.error, 404)) {
      return (
        <div className="site-container pt-[72px]">
          <div className="flex flex-col items-center py-24 text-center">
            <PackageSearch size={40} aria-hidden className="text-[color:var(--text-3)]" />
            <p className="mt-4 text-base font-semibold text-[color:var(--text)]">{t('error.PACKAGE_NOT_FOUND')}</p>
            <Link to="/store" className="mt-4 text-sm font-medium text-[color:var(--accent)]">
              {t('store.detail.backToStore')}
            </Link>
          </div>
        </div>
      )
    }
    return (
      <div className="site-container pt-[72px]">
        <div className="py-24">
          <Notice kind="error" action={<Button onClick={remote.retry}>{t('store.error.retry')}</Button>}>
            {t(errorKeyOf(remote.error))}
          </Notice>
        </div>
      </div>
    )
  }
  const entry = remote.data
  if (entry === null) return <DetailSkeleton />
  // Paid reservation (specs/store R26/R27 〔2026-12-13 补 · 付费预留〕): a paid
  // package is marked and gets the honest state instead of the install
  // instructions — purchases are not available, so the R16 install button
  // must not promise something that cannot happen.
  const paid = isPaidOf(entry)

  const copyId = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(entry.id)
      setCopied(true)
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable (permissions, non-secure origin): keep the label.
    }
  }

  const openInstall = (): void => {
    setInstallOpen(true)
    setScrollTick((value) => value + 1)
  }

  return (
    <div className="site-container pt-[72px]">
      <div className="text-sm text-[color:var(--text-3)]">
        <Link to="/store" className="hover:text-[color:var(--text)]">
          {t('nav.store')}
        </Link>
        {' / '}
        <span>{entry.name}</span>
      </div>

      <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4">
          <StoreIcon emoji={entry.iconEmoji} size={64} className="rounded-2xl bg-[color:var(--bg-subtle)]" />
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-3 text-balance text-[32px] font-semibold leading-tight text-[color:var(--text)]">
              {entry.name}
              {paid ? (
                <span
                  data-part="store-detail-paid"
                  className="rounded-full bg-[color:var(--bg-muted)] px-3 py-1 text-sm font-medium text-[color:var(--text-2)]"
                >
                  {t('store.card.paid')}
                </span>
              ) : null}
            </h1>
            <p className="mt-1 text-sm text-[color:var(--text-2)]">
              <StoreMetaLine entry={entry} language={language} updated />
            </p>
          </div>
        </div>
        {paid ? (
          <span
            data-part="store-detail-paid-state"
            className="h-10 shrink-0 cursor-not-allowed inline-flex items-center rounded-xl bg-[color:var(--bg-muted)] px-4 text-sm font-medium text-[color:var(--text-3)]"
          >
            {t('store.detail.paidUnavailable')}
          </span>
        ) : (
          <Button className="h-10 shrink-0 rounded-xl" onClick={openInstall}>
            {t('store.detail.install')}
          </Button>
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <h2 className="text-lg font-semibold text-[color:var(--text)]">{t('store.detail.overview')}</h2>
            <div className="mt-4" data-part="store-overview">
              <Markdown markdown={entry.description} />
            </div>
          </Card>
          <Card>
            <h2 className="text-lg font-semibold text-[color:var(--text)]">{t('store.detail.versions')}</h2>
            <ul className="mt-4 space-y-4">
              {entry.versions.map((version) => (
                <VersionRow key={version.version} version={version} language={language} />
              ))}
            </ul>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="text-lg font-semibold text-[color:var(--text)]">{t('store.detail.info')}</h2>
            <div className="mt-4 space-y-3">
              <InfoRow label={t('store.detail.category')}>{t(CATEGORY_LABEL_KEYS[entry.category])}</InfoRow>
              <InfoRow label={t('store.detail.homepage')}>
                {entry.homepage === null ? <span>{t('store.detail.noHomepage')}</span> : <ExternalLink url={entry.homepage} />}
              </InfoRow>
              <InfoRow label={t('store.detail.repository')}>
                {entry.repository === null ? <span>{t('store.detail.noHomepage')}</span> : <ExternalLink url={entry.repository} />}
              </InfoRow>
              <InfoRow label={t('store.detail.permissions')}>
                {entry.latest.permissions.length === 0 ? (
                  <span>{t('store.detail.permissionsNone')}</span>
                ) : (
                  <span>{entry.latest.permissions.map((permission) => t(PERMISSION_LABEL_KEYS[permission])).join(language === 'zh' ? '、' : ', ')}</span>
                )}
              </InfoRow>
              <InfoRow label={t('store.detail.size')}>{formatBytes(entry.latest.size, language)}</InfoRow>
              <InfoRow label={t('store.detail.sha256')}>
                <span className="font-[family-name:var(--mono)]">{entry.latest.sha256.slice(0, 12)}</span>
              </InfoRow>
            </div>
          </Card>
          <Card>
            <h2 className="text-lg font-semibold text-[color:var(--text)]">{t('store.detail.howToInstall')}</h2>
            {paid ? (
              <p data-part="store-detail-paid-notice" className="mt-3 text-sm leading-6 text-[color:var(--text-2)]">
                {t('store.detail.paidNotice')}
              </p>
            ) : (
              <InstallSteps />
            )}
            <div className="mt-4 flex items-center justify-between gap-3">
              <PackageIdChip id={entry.id} />
              <Button variant="secondary" className="h-9 shrink-0 text-sm" onClick={() => void copyId()}>
                {copied ? t('store.install.copied') : t('store.install.copyId')}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {installOpen ? (
        <div ref={installRef} data-part="store-install" className="mt-6 pb-16">
          <Card>
            <h2 className="text-lg font-semibold text-[color:var(--text)]">{t('store.install.title')}</h2>
            <InstallSteps />
            <p className="mt-4 text-sm text-[color:var(--text-2)]">
              <PackageIdChip id={entry.id} />
            </p>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
