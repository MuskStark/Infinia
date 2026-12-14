/*
 * The two dialogs behind the skills page's 系统搜索 entry and its gear
 * (specs/web R89 〔2026-12-13 修订〕; specs/skills R15/R16): 系统搜索 lists the
 * skills other agents keep under the home directory and imports the chosen
 * ones; 技能设置 exports every enabled skill into a directory another agent
 * reads. Both degrade to nothing in a browser (no folder picker).
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { DiscoverSkillList } from '@infinia/v2-protocol'
import { Button, Dialog, DialogContent, DialogTitle, useToast } from '@infinia/v2-ui'

import { usePlatform } from '../../platform/PlatformProvider.js'
import { SKILLS_QUERY_KEY } from '../queries.js'
import { AGENT_SKILL_DIRS, useSkillActions } from './skillActions.js'

const DISCOVER_QUERY_KEY = ['skills', 'discover'] as const
const BODY_CLASS = 'flex min-w-0 flex-col gap-3 px-5 pb-5 text-[length:var(--fs-13)] text-[color:var(--text-2)]'
const NOTE_CLASS = 'text-[length:var(--fs-12)] leading-5 text-[color:var(--text-3)]'
const LIST_CLASS = 'max-h-72 min-w-0 overflow-y-auto rounded-[var(--r-md)] border border-[color:var(--border)]'

function useDiscoverQuery(api: Api | null) {
  return useQuery<DiscoverSkillList, ApiError>({
    queryKey: DISCOVER_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('skill discovery requires an ApiProvider above the component.')
      return api.skills.discoverSkills({ signal })
    },
    enabled: api !== null,
  })
}

/** The page's dialogs by kind; `null` renders nothing. */
export function SkillDialogs({
  api,
  dialog,
  onClose,
}: {
  api: Api | null
  dialog: 'discover' | 'export' | null
  onClose: () => void
}): ReactNode {
  if (dialog === 'discover') return <SkillDiscoverDialog api={api} onClose={onClose} />
  if (dialog === 'export') return <SkillExportDialog api={api} onClose={onClose} />
  return null
}

/** 系统搜索: the other agents' skills, each with its import button. */
export function SkillDiscoverDialog({ api, onClose }: { api: Api | null; onClose: () => void }): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  /** Imports one discovered folder and refreshes the skills list. */
  const importFolder = async (directory: string): Promise<void> => {
    if (api === null) throw new Error('importing a skill requires an ApiProvider above the component.')
    await api.skills.importSkill({ directory })
    void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY })
  }
  const discover = useDiscoverQuery(api)
  const items = discover.data?.items ?? []

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent data-part="skill-discover-dialog" className="sm:max-w-md">
        <DialogTitle>{t('app.skills.discover.title')}</DialogTitle>
        <div className={BODY_CLASS}>
          <p className={NOTE_CLASS}>{t('app.skills.discover.description')}</p>
          <div className={LIST_CLASS} data-testid="skill-discover-list">
            {discover.isPending ? (
              <p className="p-3">{t('app.skills.discover.loading')}</p>
            ) : items.length === 0 ? (
              <p className="p-3" data-testid="skill-discover-empty">
                {t('app.skills.discover.empty')}
              </p>
            ) : (
              items.map((skill) => (
                <div key={skill.id} data-part="skill-discover-row" className="flex items-center gap-3 border-b border-b-[color:var(--border)] px-3 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[color:var(--text)]">{skill.name}</span>
                    <span className="block truncate text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                      {skill.agent} · {skill.id}
                    </span>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    data-testid="skill-discover-import"
                    onClick={() => {
                      void importFolder(skill.directory)
                        .then(() => {
                          toast.success(t('app.skills.import.done', { name: skill.name }))
                          void queryClient.invalidateQueries({ queryKey: DISCOVER_QUERY_KEY })
                        })
                        .catch(() => {
                          toast.error(t('app.skills.import.failed'))
                        })
                    }}
                  >
                    {t('app.skills.discover.import')}
                  </Button>
                </div>
              ))
            )}
          </div>
          <div className="flex justify-end">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t('app.skills.discover.close')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** 技能设置: export the enabled skills for another agent. */
export function SkillExportDialog({ api, onClose }: { api: Api | null; onClose: () => void }): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const platform = usePlatform()
  const { exportTo } = useSkillActions(api)
  const [busy, setBusy] = useState(false)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent data-part="skill-export-dialog" className="sm:max-w-md">
        <DialogTitle>{t('app.skills.export.title')}</DialogTitle>
        <div className={BODY_CLASS}>
          <p className={NOTE_CLASS}>{t('app.skills.export.description')}</p>
          <ul className="m-0 list-none p-0 text-[length:var(--fs-12)]">
            {AGENT_SKILL_DIRS.map((target) => (
              <li key={target.agent} className="flex justify-between gap-3 py-0.5">
                <span className="text-[color:var(--text)]">{target.agent}</span>
                <code className="text-[color:var(--text-3)]">{target.directory}</code>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t('app.common.cancel')}
            </Button>
            <Button
              size="sm"
              data-testid="skill-export-pick"
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void platform
                  .pickDirectory()
                  .then((directory) => (directory === null ? null : exportTo(directory)))
                  .then((count) => {
                    if (count === null) return
                    toast.success(t('app.skills.export.done', { total: count }))
                    onClose()
                  })
                  .catch(() => {
                    toast.error(t('app.skills.export.failed'))
                  })
                  .finally(() => {
                    setBusy(false)
                  })
              }}
            >
              {t('app.skills.export.pick')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
