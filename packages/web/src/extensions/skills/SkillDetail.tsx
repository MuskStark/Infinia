/*
 * Skill detail page (specs/web/SPEC.md R89, card U8; Cherry Studio
 * `SkillDetails/SkillDetails.tsx` 2.2.6, AGPL-3.0, rewritten for this
 * project): the back arrow + name + source badge + 全局启用 switch header, the
 * description line, the launch/menu actions and the file-browser region as its
 * honest empty state — this repo has no skill-file routes, so the skill body
 * is rendered, not wired. Uninstall rides the confirmed DELETE from
 * useSkillUninstall; the enable switch PATCHes `{enabled}` optimistically.
 */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Skill } from '@infinia/v2-protocol'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Switch,
  useToast,
} from '@infinia/v2-ui'

import {
  ArrowLeftIcon,
  FolderIcon,
  MoreIcon,
  PlayIcon,
  TrashIcon,
} from '../../settings/pageIcons.js'
import { sourceBadgeLabelKey } from './SkillsSettingsPage.js'
import { useSkillActions } from './skillActions.js'
import { useSkillUninstall } from './useSkillUninstall.js'

const BACK_BUTTON_CLASS =
  '-ml-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const QUIET_BUTTON_CLASS =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

const TRY_BUTTON_CLASS =
  'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const SOURCE_BADGE_CLASS =
  'inline-flex h-5 max-w-full shrink-0 items-center rounded-[var(--r-sm)] border border-[color:var(--border)] bg-transparent px-1.5 text-[length:var(--fs-12)] font-normal leading-none text-[color:var(--text-2)]'

export interface SkillDetailProps {
  skill: Skill
  api: Api | null
  /** Back to the list. */
  onBack: () => void
  /** Cache patch + transition after a confirmed uninstall. */
  onUninstalled: (skillId: string) => void
  /** Opens the export dialog (specs/skills R16). */
  onExport: () => void
}

export function SkillDetail({ skill, api, onBack, onUninstalled, onExport }: SkillDetailProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const actions = useSkillActions(api)
  // Optimistic enable toggle (F4.6 semantics, same as the list rows).
  const [enabled, setEnabled] = useState(skill.enabled)
  const [pending, setPending] = useState(false)
  const uninstall = useSkillUninstall({ api, onUninstalled })

  const toggleEnabled = (next: boolean): void => {
    if (api === null) return
    setEnabled(next)
    setPending(true)
    api.skills
      .updateSkill(skill.id, { enabled: next })
      .then(() => {
        setPending(false)
      })
      .catch(() => {
        setEnabled(!next)
        setPending(false)
        toast.error(t('app.extensions.toggleFailed'))
      })
  }

  return (
    <div data-part="skill-detail" data-skill-id={skill.id} className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
      {/* Header: back · name · source · global enable · actions. */}
      <div className="flex min-w-0 shrink-0 flex-wrap items-start gap-x-2 gap-y-2 pb-2">
        <button
          type="button"
          aria-label={t('app.skills.back')}
          title={t('app.skills.back')}
          data-part="detail-back"
          onClick={onBack}
          className={BACK_BUTTON_CLASS}
        >
          <ArrowLeftIcon />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div data-part="detail-name" className="min-w-0 truncate text-[length:var(--fs-18)] font-semibold text-[color:var(--text)]">
              {skill.name}
            </div>
            <span data-part="skill-source" className={SOURCE_BADGE_CLASS}>
              {t(sourceBadgeLabelKey(skill.source))}
            </span>
            <span className="ml-2 flex items-center gap-2">
              <span className="text-[length:var(--fs-12)] text-[color:var(--text-2)]">{t('app.skills.globalEnabled')}</span>
              <Switch
                size="sm"
                checked={enabled}
                disabled={api === null || pending}
                aria-label={t('app.skills.toggleAria', { name: skill.name })}
                data-part="skill-toggle"
                data-enabled={enabled ? 'true' : 'false'}
                onCheckedChange={toggleEnabled}
                className="data-[state=checked]:bg-[color:var(--success)]"
              />
            </span>
          </div>
          <p data-part="skill-detail-description" className="mt-1 text-[length:var(--fs-13)] leading-5 text-[color:var(--text-2)]">
            {skill.description !== '' ? skill.description : t('app.skills.detail.noDescription')}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" data-part="skill-try" className={TRY_BUTTON_CLASS} onClick={() => actions.trySkill(skill)}>
            <PlayIcon className="h-3.5 w-3.5" />
            {t('app.skills.tryNow')}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={t('app.common.more')} data-part="skill-menu" className={QUIET_BUTTON_CLASS}>
                <MoreIcon />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {actions.desktop ? (
                <DropdownMenuItem data-part="skill-open-folder" onSelect={() => actions.openFolder(skill)}>
                  <FolderIcon />
                  {t('app.skills.detail.openFolder')}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem data-part="skill-external-agents" onSelect={onExport}>
                {t('app.skills.detail.externalAgents')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                data-part="skill-uninstall"
                onSelect={() => {
                  uninstall(skill)
                }}
              >
                <TrashIcon />
                {t('app.extensions.skill.uninstall')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Body: the file browser region has no backing routes — honest empty. */}
      <div data-part="skill-files" className="flex min-h-80 min-w-0 flex-1 items-start pt-2">
        <EmptyState compact title={t('app.skills.detail.noFiles')} className="w-full py-14" />
      </div>
    </div>
  )
}
