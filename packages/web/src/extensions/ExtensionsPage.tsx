/*
 * Extensions overview (F4.6, /extensions; card U8 split the settings-side
 * 技能 section off to extensions/skills/SkillsSettingsPage.tsx, R89): the
 * unified list from extensions-light.png — skills (name, description,
 * source badge, enable toggle, uninstall) above MCP servers (name,
 * transport, status, enable toggle; the row opens the server's detail in
 * settings). Toggles apply optimistically: the cache patches first, the
 * PATCH confirms, and any failure restores the snapshot and toasts.
 *
 * Uninstall rides the DELETE /skills/:id route (specs/http R39) through the
 * client SDK's `deleteSkill`〔2026-12-03 补〕. Built-in skills are
 * uninstallable only through the API's answer: the server replies 409
 * SKILL_BUILTIN_CONFLICT and the page toasts 内置技能不可卸载 — the UI never
 * silently hides the affordance.
 */
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Skill, SkillList, SkillSource } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../chat/session/api.js'
import { ContentColumn } from '../app/ContentColumn.js'
import { MCP_SERVERS_QUERY_KEY, useMcpServersQuery } from '../settings/mcp/queries.js'
import { statusBadgeClass, statusLabelKey, transportLabelKey } from '../settings/mcp/status.js'
import { SKILLS_QUERY_KEY, useSkillsQuery } from './queries.js'
import { SkillsSettingsPage } from './skills/SkillsSettingsPage.js'

export interface ExtensionsPageProps {
  /** Inside the settings shell the heading reads 技能与扩展 instead of 扩展. */
  embedded?: boolean | undefined
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

const SECTION_CLASS = 'mt-7'

const HEADING_CLASS = 'text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]'

const ROW_CLASS = 'mt-2 flex items-center gap-3 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] px-3.5 py-2.5'

const NAME_CLASS = 'text-[length:var(--fs-14)] font-medium text-[color:var(--text)]'

const SUB_CLASS = 'mt-0.5 text-[length:var(--fs-13)] text-[color:var(--text-2)]'

const SOURCE_CLASS = 'inline-flex items-center whitespace-nowrap rounded-full bg-[color:var(--bg-muted)] px-2 py-[1px] text-[length:var(--fs-12)] text-[color:var(--text-2)]'

const BUTTON_CLASS =
  'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const SWITCH_CLASS =
  'relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-[var(--r-pill)] border-0 transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const SWITCH_ON = `${SWITCH_CLASS} bg-[color:var(--success)]`
const SWITCH_OFF = `${SWITCH_CLASS} bg-[color:var(--border-strong)]`

export function sourceLabelKey(source: SkillSource): 'app.extensions.source.builtin' | 'app.extensions.source.user' | 'app.extensions.source.project' {
  switch (source) {
    case 'builtin':
      return 'app.extensions.source.builtin'
    case 'project':
      return 'app.extensions.source.project'
    default:
      return 'app.extensions.source.user'
  }
}

/**
 * R89 (card U8): inside the settings shell the 技能 section renders the
 * Cherry skills page (extensions/skills); the /extensions overview route
 * keeps the F4.6 unified list. Split before the hooks so both branches own
 * their hook sets (the overview is the only hookful one).
 */
export function ExtensionsPage({ api, embedded }: ExtensionsPageProps): ReactNode {
  if (embedded === true) {
    return <SkillsSettingsPage api={api} />
  }
  return <ExtensionsOverview api={api} />
}

/** The F4.6 overview body (skills + MCP servers unified list). */
function ExtensionsOverview({ api: apiProp }: { api: Api | null | undefined }): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const queryClient = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const skillsQuery = useSkillsQuery(api)
  const serversQuery = useMcpServersQuery(api)
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null)
  const [uninstallingId, setUninstallingId] = useState<string | null>(null)

  const skills = skillsQuery.data?.items ?? []
  const servers = serversQuery.data?.items ?? []
  const selectedSkill = skills.find((skill) => skill.id === selectedSkillId) ?? null

  /** Generic optimistic toggle: patch the cache, call the API, roll back on failure. */
  function toggleEntry<T extends { id: string; enabled: boolean }>(options: {
    queryKey: readonly unknown[]
    entry: T
    next: T
    call: () => Promise<T>
  }): void {
    const { queryKey, entry, next, call } = options
    const previous = queryClient.getQueryData<{ items: T[]; nextCursor: unknown }>(queryKey)
    queryClient.setQueryData<{ items: T[]; nextCursor: unknown }>(queryKey, (current) => {
      if (current === undefined) return current
      return {
        ...current,
        items: current.items.map((item) => (item.id === entry.id ? next : item)),
      }
    })
    call().then(
      (updated) => {
        queryClient.setQueryData<{ items: T[]; nextCursor: unknown }>(queryKey, (current) => {
          if (current === undefined) return current
          return {
            ...current,
            items: current.items.map((item) => (item.id === updated.id ? updated : item)),
          }
        })
      },
      () => {
        if (previous !== undefined) queryClient.setQueryData(queryKey, previous)
        toast.error(t('app.extensions.toggleFailed'))
      },
    )
  }

  const toggleSkill = (skill: Skill): void => {
    if (api === null) return
    const next = { ...skill, enabled: !skill.enabled }
    toggleEntry<Skill>({
      queryKey: SKILLS_QUERY_KEY,
      entry: skill,
      next,
      call: () => api.skills.updateSkill(skill.id, { enabled: next.enabled }),
    })
  }

  const toggleServer = (server: { id: string; enabled: boolean }): void => {
    if (api === null) return
    toggleEntry({
      queryKey: MCP_SERVERS_QUERY_KEY,
      entry: server,
      next: { ...server, enabled: !server.enabled },
      call: () => api.mcp.updateMcpServer(server.id, { enabled: !server.enabled }),
    })
  }

  const uninstall = (skill: Skill): void => {
    if (uninstallingId !== null) return
    setUninstallingId(skill.id)
    // F4.6 with the client SDK (〔2026-12-03 补〕): the DELETE rides the
    // `deleteSkill` API function — same route, same 409 semantics for
    // builtins; the bootstrap adapter is gone.
    const run = async (id: string): Promise<void> => {
      if (api === null) throw new Error('the Api is unavailable')
      await api.skills.deleteSkill(id)
    }
    run(skill.id).then(
      () => {
        setUninstallingId(null)
        queryClient.setQueryData<SkillList>(SKILLS_QUERY_KEY, (current) =>
          current === undefined ? current : { ...current, items: current.items.filter((item) => item.id !== skill.id) },
        )
        void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY })
        if (selectedSkillId === skill.id) setSelectedSkillId(null)
        toast.success(t('app.extensions.skill.uninstalled', { name: skill.name }))
      },
      (error: ApiError) => {
        setUninstallingId(null)
        if (error.status === 409 || error.code === 'SKILL_BUILTIN_CONFLICT') {
          toast.error(t('app.extensions.skill.builtinProtected'))
        } else {
          toast.error(t('app.extensions.skill.uninstallFailed'))
        }
      },
    )
  }

  const openServerInSettings = (serverId: string): void => {
    void navigate({ to: '/settings/$section', params: { section: 'mcp' }, search: { server: serverId } })
  }

  return (
    // R129 (E247): the page root is the shared content column — the route's
    // one page-scroll root.
    <ContentColumn data-part="page-scroll" data-page="extensions">
      {/* R101 (card U5): this body serves only the /extensions route now —
          a main-window page, not a settings section — so it keeps its page
          title. The settings 技能 section renders the R89 skills page. */}
      <h1
        data-part="settings-section-title"
        className="text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]"
      >
        {t('page.extensions.title')}
      </h1>

      <section data-part="extensions-skills" className={SECTION_CLASS}>
        <h2 className={HEADING_CLASS}>{t('app.extensions.skills')}</h2>
        {skills.length === 0 ? (
          <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('app.extensions.skills.empty')}</p>
        ) : (
          <ul className="flex flex-col">
            {skills.map((skill) => (
              <li key={skill.id} className={ROW_CLASS} data-part="skill-row" data-skill-id={skill.id} data-source={skill.source}>
                <button
                  type="button"
                  data-part="skill-open"
                  onClick={() => {
                    setSelectedSkillId(skill.id)
                  }}
                  className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
                >
                  <span className={NAME_CLASS}>{skill.name}</span>
                  <span className={`block truncate ${SUB_CLASS}`}>{skill.description}</span>
                </button>
                <span data-part="skill-source" className={SOURCE_CLASS}>
                  {t(sourceLabelKey(skill.source))}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={skill.enabled}
                  aria-label={t('app.extensions.toggle.aria', { name: skill.name })}
                  data-part="extension-toggle"
                  data-enabled={skill.enabled ? 'true' : 'false'}
                  onClick={() => {
                    toggleSkill(skill)
                  }}
                  className={skill.enabled ? SWITCH_ON : SWITCH_OFF}
                >
                  <span
                    className={`inline-block h-[16px] w-[16px] rounded-full bg-[color:var(--bg)] transition-transform ${skill.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
                  />
                </button>
                <button
                  type="button"
                  data-part="skill-uninstall"
                  disabled={uninstallingId !== null}
                  onClick={() => {
                    uninstall(skill)
                  }}
                  className={BUTTON_CLASS}
                >
                  {t('app.extensions.skill.uninstall')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {selectedSkill !== null ? (
          <div data-part="skill-detail" data-skill-id={selectedSkill.id} className="mt-3 rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-3.5 py-3">
            <h3 className={NAME_CLASS}>{selectedSkill.name}</h3>
            <p className={`${SUB_CLASS} mt-1`}>
              <span className="font-medium text-[color:var(--text)]">{t('app.extensions.detail.description')}:</span>{' '}
              {selectedSkill.description}
            </p>
            <p className={`${SUB_CLASS} mt-0.5`}>
              <span className="font-medium text-[color:var(--text)]">{t('app.extensions.detail.source')}:</span>{' '}
              {t(sourceLabelKey(selectedSkill.source))}
            </p>
          </div>
        ) : null}
      </section>

      <section data-part="extensions-mcp" className={SECTION_CLASS}>
        <h2 className={HEADING_CLASS}>{t('app.extensions.mcpServers')}</h2>
        {servers.length === 0 ? (
          <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('app.extensions.mcp.empty')}</p>
        ) : (
          <ul className="flex flex-col">
            {servers.map((server) => (
              <li key={server.id} className={ROW_CLASS} data-part="mcp-row" data-server-id={server.id}>
                <button
                  type="button"
                  data-part="mcp-open"
                  title={t('app.extensions.mcp.open', { name: server.name })}
                  onClick={() => {
                    openServerInSettings(server.id)
                  }}
                  className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
                >
                  <span className={NAME_CLASS}>{server.name}</span>
                  <span className={`block truncate ${SUB_CLASS}`}>
                    {t(transportLabelKey(server.transport))}
                  </span>
                </button>
                <span
                  data-part="mcp-status"
                  data-status={server.status}
                  className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-[1px] text-[length:var(--fs-12)] ${statusBadgeClass(server.status)}`}
                >
                  {t(statusLabelKey(server.status))}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={server.enabled}
                  aria-label={t('app.extensions.toggle.aria', { name: server.name })}
                  data-part="extension-toggle"
                  data-enabled={server.enabled ? 'true' : 'false'}
                  onClick={() => {
                    toggleServer(server)
                  }}
                  className={server.enabled ? SWITCH_ON : SWITCH_OFF}
                >
                  <span
                    className={`inline-block h-[16px] w-[16px] rounded-full bg-[color:var(--bg)] transition-transform ${server.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </ContentColumn>
  )
}
