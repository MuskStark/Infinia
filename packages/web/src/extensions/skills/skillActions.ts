/*
 * The actions behind the skills page's formerly disabled controls (specs/web
 * R89 〔2026-12-13 修订〕; semantics specs/skills R14–R17): open a skill's
 * folder, try it or create one with the agent (a new session with a prefilled
 * draft), search the plugin store, import a local folder and export the
 * enabled skills to a directory another agent reads. Desktop-only actions
 * are absent in a browser instead of rendered disabled.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import { useToast } from '@infinia/v2-ui'
import type { Skill } from '@infinia/v2-protocol'

import { NEW_SESSION_DRAFT_ID, useDraftStore } from '../../chat/session/draftStore.js'
import { usePlatform } from '../../platform/PlatformProvider.js'
import { SKILLS_QUERY_KEY } from '../queries.js'

/** Where other agents read skills from — the export dialog names them. */
export const AGENT_SKILL_DIRS: readonly { readonly agent: string; readonly directory: string }[] = [
  { agent: 'Claude Code', directory: '~/.claude/skills' },
  { agent: 'Codex', directory: '~/.codex/skills' },
  { agent: 'Cursor', directory: '~/.cursor/skills' },
  { agent: 'OpenCode', directory: '~/.config/opencode/skills' },
]

export function useSkillActions(api: Api | null) {
  const { t } = useTranslation()
  const toast = useToast()
  const platform = usePlatform()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const desktop = platform.capabilities().desktop

  /** A new session whose composer already holds `text` (the home route). */
  const openNewSessionWith = (text: string): void => {
    useDraftStore.getState().setDraft(NEW_SESSION_DRAFT_ID, text)
    void navigate({ to: '/' })
  }

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY })
  }

  /** Opens the skill's folder in the file manager (R15). */
  const openFolder = (skill: Skill): void => {
    void platform.revealInFolder(skill.directory).then((opened) => {
      if (!opened) toast.error(t('app.skills.folder.openFailed'))
    })
  }

  /** 立即试用: a new session asking the assistant to use the skill. */
  const trySkill = (skill: Skill): void => {
    openNewSessionWith(t('app.skills.tryPrompt', { name: skill.name }))
  }

  /** 通过智能体创建: a new session asking the assistant to author a skill. */
  const createWithAgent = (): void => {
    openNewSessionWith(t('app.skills.createPrompt'))
  }

  /** 在线搜索: the plugin store, opened on its 技能 section. */
  const onlineSearch = (): void => {
    void navigate({ to: '/store', search: { kind: 'skill' } })
  }

  /** 本地导入: pick a skill folder; it becomes a user skill (R14). */
  const importLocal = (): void => {
    if (api === null) return
    void platform.pickDirectory().then((directory) => {
      if (directory === null) return
      return api.skills
        .importSkill({ directory })
        .then((skill) => {
          refresh()
          toast.success(t('app.skills.import.done', { name: skill.name }))
        })
        .catch((error: unknown) => {
          const code = (error as { code?: unknown }).code
          toast.error(
            code === 'SKILL_CONFLICT'
              ? t('app.skills.import.conflict')
              : code === 'UNPROCESSABLE_SKILL_INVALID'
                ? t('app.skills.import.notASkill')
                : t('app.skills.import.failed'),
          )
        })
    })
  }

  /** Copies every enabled skill into `directory` (R16); resolves to the count. */
  const exportTo = async (directory: string): Promise<number> => {
    if (api === null) throw new Error('exporting skills requires an ApiProvider above the component.')
    const result = await api.skills.exportSkills({ directory })
    return result.exported.length
  }

  return { desktop, openFolder, trySkill, createWithAgent, onlineSearch, importLocal, exportTo }
}
