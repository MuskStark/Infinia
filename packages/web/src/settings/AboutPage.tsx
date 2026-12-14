/*
 * About page (F4.10, design about-light.png): version (GET /health), the
 * AGPL-3.0 license statement with its external link, the upstream notices
 * (copy per NOTICE.md — Cherry Studio component library MIT, ported renderer
 * code AGPL-3.0, the Apache-2.0 architecture reference consulted not copied)
 * and the third-party license list dialog, which fetches
 * THIRD-PARTY-NOTICES.md carried as a static asset by the build (vite.config
 * copies it from the repository root; a failed load shows 无法加载).
 */
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { useDialog } from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { HEALTH_QUERY_KEY } from './queries.js'
import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { ACTION_BUTTON_CLASS, SettingsRow } from './controls.js'
import { isDeveloperPreview } from './developerPreview.js'
import { UpdatePanel } from './UpdatePanel.js'
import { AppLogo } from '../app/AppLogo.js'

/** The static asset path the build carries (see vite.config.ts; base '/'). */
const THIRD_PARTY_NOTICES_URL = '/THIRD-PARTY-NOTICES.md'

const GNU_LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html'

interface HealthLike {
  version: string
}

/** The upstream statement lines, verbatim in spirit from NOTICE.md. */
function upstreamLines(t: (key: string) => string): string[] {
  return [
    t('app.about.upstream.line1'),
    t('app.about.upstream.line2'),
    t('app.about.upstream.line3'),
    t('app.about.upstream.line4'),
    t('app.about.upstream.line5'),
  ]
}

function UpstreamStatement({ lines }: { lines: string[] }): ReactNode {
  return (
    <ul data-part="about-upstream-list" className="m-0 max-w-[520px] list-disc pl-5 text-[length:var(--fs-13)] leading-6 text-[color:var(--text-2)]">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  )
}

type NoticesState = 'loading' | 'ready' | 'error'

/** Fetches the carried THIRD-PARTY-NOTICES.md and renders it as text. */
function ThirdPartyNoticesContent(): ReactNode {
  const { t } = useTranslation()
  const [state, setState] = useState<NoticesState>('loading')
  const [text, setText] = useState('')

  useEffect(() => {
    let alive = true
    fetch(THIRD_PARTY_NOTICES_URL)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = await response.text()
        if (!alive) return
        setText(body)
        setState('ready')
      })
      .catch(() => {
        if (alive) setState('error')
      })
    return () => {
      alive = false
    }
  }, [])

  if (state === 'loading') {
    return (
      <p data-part="notices-loading" className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">
        {t('app.about.thirdParty.loading')}
      </p>
    )
  }
  if (state === 'error') {
    return (
      <p data-part="notices-error" className="text-[length:var(--fs-13)] text-[color:var(--danger)]">
        {t('app.about.thirdParty.loadFailed')}
      </p>
    )
  }
  return (
    <pre
      data-part="notices-text"
      className="max-h-[380px] max-w-[560px] overflow-auto whitespace-pre-wrap font-[family-name:var(--mono)] text-[length:var(--fs-12)] leading-5 text-[color:var(--text-2)]"
    >
      {text}
    </pre>
  )
}

export interface AboutPageProps {
  /**
   * Where the page mounts. It serves two hosts (R30) and is itself the content
   * column in both (R128 ② / R129): the settings window's 关于 section marks
   * the column `settings-column`; the main window's /about route marks it
   * `page-scroll` — the route's one and only column.
   */
  layout?: 'settings' | 'page'
}

export function AboutPage({ layout = 'settings' }: AboutPageProps = {}): ReactNode {
  const { t } = useTranslation()
  const dialog = useDialog()
  const api = useOptionalApi()
  // R30: the page also mounts as the /about route, whose bare previews (and
  // the nav-rail route tests) run without the provider stack — the optional
  // platform seam degrades to the browser registry instead of throwing.
  const platform = useOptionalPlatform()

  const health = useQuery<HealthLike, Error, HealthLike>({
    queryKey: HEALTH_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('AboutPage requires an ApiProvider above the component.')
      return api.health.getHealth({ signal })
    },
    enabled: api !== null,
    retry: false,
  })

  const version = health.data?.version ?? null

  const showUpstream = (): void => {
    void dialog.show({
      title: t('app.about.upstream.dialogTitle'),
      content: <UpstreamStatement lines={upstreamLines((key) => t(key))} />,
      closeLabel: t('app.common.close'),
    })
  }

  const showThirdParty = (): void => {
    void dialog.show({
      title: t('app.about.thirdParty.dialogTitle'),
      content: <ThirdPartyNoticesContent />,
      closeLabel: t('app.common.close'),
    })
  }

  const openLicense = (): void => {
    void platform.openExternal(GNU_LICENSE_URL)
  }

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the old max-w-[720px]/mt-4 wrappers are
    // gone). The logo row starts at the column's top like Cherry's about group
    // (`mt-0`); no extra top margin.
    <ContentColumn
      data-part={layout === 'page' ? 'page-scroll' : 'settings-column'}
      data-page="settings-about"
      width="form"
    >
      <div className="flex items-center gap-4">
        <AppLogo data-part="about-logo" className="h-14 w-14 flex-none select-none" />
        <div>
          <div data-part="about-name" className="text-[length:var(--fs-18)] font-semibold text-[color:var(--text)]">
            Infinia
          </div>
          <div data-part="about-version" className="mt-0.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
            {version === null ? '…' : t(isDeveloperPreview(version) ? 'app.about.versionPreview' : 'app.about.version', { version })}
          </div>
        </div>
      </div>

      <div className="mt-4">
        <UpdatePanel />

        <SettingsRow label={t('app.about.license')}>
          <p data-part="about-license-text" className="max-w-[520px] text-[length:var(--fs-13)] leading-6 text-[color:var(--text-2)]">
            {t('app.about.licenseText')}
          </p>
          <button type="button" data-part="about-license-link" onClick={openLicense} className={`${ACTION_BUTTON_CLASS} mt-2`}>
            {t('app.about.licenseLink')}
          </button>
        </SettingsRow>

        <SettingsRow label={t('app.about.upstream')}>
          <UpstreamStatement lines={upstreamLines((key) => t(key))} />
          <button type="button" data-part="about-upstream-show" onClick={showUpstream} className={`${ACTION_BUTTON_CLASS} mt-2`}>
            {t('app.about.upstream.show')}
          </button>
        </SettingsRow>

        <SettingsRow label={t('app.about.thirdParty')}>
          <p className="max-w-[520px] text-[length:var(--fs-13)] leading-6 text-[color:var(--text-2)]">
            {t('app.about.thirdPartyText')}
          </p>
          <button type="button" data-part="about-third-party-show" onClick={showThirdParty} className={`${ACTION_BUTTON_CLASS} mt-2`}>
            {t('app.about.thirdParty.show')}
          </button>
        </SettingsRow>
      </div>
    </ContentColumn>
  )
}
