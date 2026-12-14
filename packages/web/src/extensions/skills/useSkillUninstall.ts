/*
 * Confirmed uninstall for the skills settings page (R89, card U8): opens the
 * confirm dialog, rides the existing `DELETE /skills/:id` route and toasts the
 * outcome — the 409 SKILL_BUILTIN_CONFLICT answer keeps built-in skills
 * protected (F4.6 semantics). The cache is patched by the caller's
 * `onUninstalled`, so list and detail stay in one source of truth.
 */
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Skill } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

export interface SkillUninstallOptions {
  api: Api | null
  /** Cache patch + list/detail transition after a successful DELETE. */
  onUninstalled: (skillId: string) => void
}

export function useSkillUninstall(options: SkillUninstallOptions): (skill: Skill) => void {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()

  return (skill: Skill): void => {
    if (options.api === null) return
    void dialog
      .confirm({
        title: t('app.skills.delete.title'),
        message: t('app.skills.delete.message'),
        confirmLabel: t('app.extensions.skill.uninstall'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return
        options.api?.skills.deleteSkill(skill.id).then(
          () => {
            toast.success(t('app.extensions.skill.uninstalled', { name: skill.name }))
            options.onUninstalled(skill.id)
          },
          (error: ApiError) => {
            if (error.status === 409 || error.code === 'SKILL_BUILTIN_CONFLICT') {
              toast.error(t('app.extensions.skill.builtinProtected'))
            } else {
              toast.error(t('app.extensions.skill.uninstallFailed'))
            }
          },
        )
      })
  }
}
