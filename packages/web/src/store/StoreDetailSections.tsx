/*
 * The StoreDetail dialog's body sections (specs/web R132, card R10.23): the
 * confirm panel of the two-step install and the four view sections of a
 * catalog entry. Extracted from StoreDetail.tsx to keep both files under the
 * 500-line gate; the dialog owns state and routing, these own rendering.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { Permission, StoreEntry } from '@infinia/v2-protocol'

import { Markdown } from '../chat/markdown/Markdown.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { ShieldIcon } from './icons.js'
import { formatDate } from './model.js'

const PERMISSION_TEXT: Record<Permission, 'app.store.permission.exec' | 'app.store.permission.network'> = {
  exec: 'app.store.permission.exec',
  network: 'app.store.permission.network',
}

const SECTION_TITLE_CLASS = 'text-[length:var(--fs-14)] font-semibold text-[color:var(--text)]'
const PERMISSION_ROW_CLASS = 'flex items-center gap-2.5 rounded-xl border border-[color:var(--border)] px-3 py-2.5'
const REQUIRED_TAG_CLASS =
  'ml-auto rounded-full bg-[color:var(--bg-muted)] px-2 py-[1px] text-xs text-[color:var(--text-2)]'

/** One permission line with its 必需 tag. */
function PermissionRow({ permission }: { permission: Permission }): ReactNode {
  const { t } = useTranslation()
  return (
    <div className={PERMISSION_ROW_CLASS}>
      <span aria-hidden="true" className="text-[color:var(--text-3)] [&_svg]:h-4 [&_svg]:w-4">
        <ShieldIcon />
      </span>
      <span className="text-[length:var(--fs-13)] text-[color:var(--text)]">{t(PERMISSION_TEXT[permission])}</span>
      <span className={REQUIRED_TAG_CLASS}>{t('app.store.permission.required')}</span>
    </div>
  )
}

function PermissionList({ permissions }: { permissions: readonly Permission[] }): ReactNode {
  const { t } = useTranslation()
  if (permissions.length === 0) {
    return <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.store.permission.none')}</p>
  }
  return (
    <div className="flex flex-col gap-2">
      {permissions.map((permission) => (
        <PermissionRow key={permission} permission={permission} />
      ))}
    </div>
  )
}

/** The two count phrases of a package's contents ("2 个 MCP 服务器", "1 个技能"). */
function useKindCounts(servers: number, skills: number): { servers: string; skills: string } {
  const { t } = useTranslation()
  return {
    servers: t(servers === 1 ? 'app.store.contents.servers_one' : 'app.store.contents.servers_other', { n: servers }),
    skills: t(skills === 1 ? 'app.store.contents.skills_one' : 'app.store.contents.skills_other', { n: skills }),
  }
}

/** 「包含…」 of the detail: only the kinds the package has are named, never "0 个". */
function useContentsLine(servers: number, skills: number): string {
  const { t } = useTranslation()
  const counts = useKindCounts(servers, skills)
  if (servers === 0) return t('app.store.contents.summarySkills', { skills: counts.skills })
  if (skills === 0) return t('app.store.contents.summaryServers', { servers: counts.servers })
  return t('app.store.contents.summary', counts)
}

/** 「将添加…」 of the confirm panel, by the same rule. */
function useAddingLine(servers: number, skills: number): string {
  const { t } = useTranslation()
  const counts = useKindCounts(servers, skills)
  if (servers === 0) return t('app.store.confirm.addingSkills', { skills: counts.skills })
  if (skills === 0) return t('app.store.confirm.addingServers', { servers: counts.servers })
  return t('app.store.confirm.adding', counts)
}

/** The confirm panel (R132): title, hint, permissions, adding line, warning. */
export function ConfirmPanel({
  permissions,
  servers,
  skills,
  local,
}: {
  permissions: readonly Permission[]
  servers: number
  skills: number
  local: boolean
}): ReactNode {
  const { t } = useTranslation()
  const adding = useAddingLine(servers, skills)
  return (
    <div data-part="store-confirm" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
          {t('app.store.confirm.title')}
        </h2>
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.store.confirm.hint')}</p>
      </div>
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.permissions')}</h3>
        <PermissionList permissions={permissions} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.contents')}</h3>
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]" data-part="store-confirm-adding">
          {adding}
        </p>
        {local ? (
          <p
            data-part="store-confirm-local-warning"
            className="rounded-[10px] bg-[color:var(--danger-soft)] px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
          >
            {t('app.store.confirm.localWarning')}
          </p>
        ) : null}
      </section>
    </div>
  )
}

/** The four view sections (R132): overview, permissions, contents, versions. */
export function EntrySections({ entry, language }: { entry: StoreEntry; language: string }): ReactNode {
  const { t } = useTranslation()
  const platform = usePlatform()
  const contents = useContentsLine(entry.latest.servers, entry.latest.skills)
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.overview')}</h3>
        <Markdown text={entry.description} platform={platform} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.permissions')}</h3>
        <PermissionList permissions={entry.latest.permissions} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.contents')}</h3>
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{contents}</p>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className={SECTION_TITLE_CLASS}>{t('app.store.detail.versions')}</h3>
        <div className="flex flex-col gap-2">
          {entry.versions.slice(0, 5).map((version) => (
            <div key={version.version} className="flex flex-col gap-0.5 rounded-xl px-1 py-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[length:var(--fs-13)] font-medium text-[color:var(--text)]">
                  v{version.version}
                </span>
                <span className="text-xs text-[color:var(--text-3)]">
                  {formatDate(version.publishedAt, language)}
                </span>
              </div>
              {version.changelog !== null && version.changelog !== '' ? (
                <p className="text-xs leading-5 text-[color:var(--text-2)]">{version.changelog}</p>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
