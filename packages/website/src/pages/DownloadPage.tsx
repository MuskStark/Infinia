import { Download } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import type { Platform } from '@infinia/v2-protocol'

import { useI18n } from '../i18n/index.js'
import { formatDate } from '../lib/format.js'
import { useDocumentTitle } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { detectClientHints, pickPlatform } from './download/model.js'
import { PLATFORM_TABLE } from './download/platforms.js'

/*
 * The download page (specs/website R18, E11): the version headline, one card
 * with a tab per published platform around the neutral download button and
 * the other builds underneath. Only platforms present in the release's
 * assets appear; without a release the card says so and points at the repo.
 * The initial tab comes from the user agent; client hints refine it once.
 */

/**
 * The channel line of a version: anything with a pre-release suffix
 * (`-preview.1`, `-alpha.2`) is a pre-release; only a bare `X.Y.Z` is a
 * stable release. A developer preview must never be presented as 正式版.
 */
export function channelOf(version: string): 'download.stable' | 'download.prerelease' {
  return /-[^+]+$/.test(version.split('+')[0] ?? '') ? 'download.prerelease' : 'download.stable'
}

const DOWNLOAD_BUTTON_CLASS =
  'inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[color:var(--text)] px-8 text-[15px] font-semibold text-[color:var(--bg)] transition-colors hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]'

export default function DownloadPage() {
  const { t, language } = useI18n()
  const { config } = useSite()
  useDocumentTitle(t('page.title.download'))
  const release = config.release
  const available = useMemo<readonly Platform[]>(
    () => release?.assets.map((asset) => asset.platform) ?? [],
    [release],
  )
  const [selected, setSelected] = useState<Platform | null>(() => pickPlatform(window.navigator.userAgent, null, available))

  useEffect(() => {
    // The first paint already has a UA-based tab; the hints only refine it.
    let cancelled = false
    void detectClientHints().then((hints) => {
      if (cancelled) return
      setSelected(pickPlatform(window.navigator.userAgent, hints, available))
    })
    return () => {
      cancelled = true
    }
  }, [available])

  const repository = config.repositoryUrl
  const asset = release?.assets.find((candidate) => candidate.platform === selected)
  const others = release?.assets.filter((candidate) => candidate.platform !== selected) ?? []

  return (
    <div className="site-container pt-[72px]">
      <div className="flex flex-col items-center py-16 text-center md:py-24">
        <h1 className="text-balance text-[32px] font-bold leading-none text-[color:var(--text)] md:text-[48px]">
          {release !== null ? `${t('site.name')} ${release.version}` : t('site.name')}
        </h1>
        {release !== null && (
          <p className="mt-4 text-base leading-6 text-[color:var(--text-2)]">
            {t(channelOf(release.version))}
            {' · '}
            {formatDate(release.publishedAt, language)}
            {repository !== null && (
              <>
                {' · '}
                <a
                  href={repository}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[color:var(--accent)] transition-colors hover:underline"
                >
                  {t('download.changelog')}
                </a>
              </>
            )}
          </p>
        )}

        <div className="mt-6 w-full max-w-3xl overflow-hidden rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] text-left">
          {available.length > 0 && (
            <div role="tablist" aria-label={t('download.platformLabel')} className="flex overflow-x-auto border-b border-[color:var(--border)]">
              {available.map((platform) => {
                const info = PLATFORM_TABLE[platform]
                const Icon = info.icon
                const active = platform === selected
                return (
                  <button
                    key={platform}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelected(platform)}
                    className={`flex h-12 shrink-0 items-center gap-2 rounded-[10px] px-5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[color:var(--bg-muted)] text-[color:var(--text)]'
                        : 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]'
                    }`}
                  >
                    <Icon size={16} aria-hidden />
                    {t(info.labelKey)}
                  </button>
                )
              })}
            </div>
          )}

          <div className="flex justify-center p-8">
            {asset !== undefined ? (
              <a href={asset.url} target="_blank" rel="noopener noreferrer" className={DOWNLOAD_BUTTON_CLASS}>
                <Download size={18} aria-hidden />
                {t(PLATFORM_TABLE[asset.platform].actionKey)}
              </a>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <p className="text-sm leading-[1.6] text-[color:var(--text-2)]">{t('download.none')}</p>
                {repository !== null && (
                  <a
                    href={repository}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm font-medium text-[color:var(--accent)] transition-colors hover:underline"
                  >
                    {t('download.repository')}
                  </a>
                )}
              </div>
            )}
          </div>

          {others.length > 0 && (
            <div className="border-t border-[color:var(--border)] px-8 py-4">
              <p className="text-[13px] leading-5 text-[color:var(--text-3)]">{t('download.otherBuilds')}</p>
              {others.map((other) => {
                const info = PLATFORM_TABLE[other.platform]
                return (
                  <div key={other.platform} className="flex h-12 items-center justify-between">
                    <span className="text-sm text-[color:var(--text)]">{t(info.labelKey)}</span>
                    <a
                      href={other.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t(info.actionKey)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[color:var(--border)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]"
                    >
                      <Download size={16} aria-hidden />
                    </a>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
