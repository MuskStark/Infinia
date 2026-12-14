/*
 * Permissions & sandbox settings page (specs/web/SPEC.md R32, card W9): the
 * 权限与沙箱 section's real page. Three read-only groups:
 * ① 默认沙箱 — the three-level explanation table; the row labels are the
 *    same `app.chat.sandbox.*` keys the chat sandbox picker renders, the
 *    per-level wording mirrors the agent's permission decision table (S-03
 *    R3) and the read-only port trimming. The picker itself lives on the
 *    默认模型 page (R28) — this page only shows the current default.
 * ② 权限规则 — S-15 has no permissions route yet, so instead of a rule list
 *    the group shows the rules-file path (derived from the workspace
 *    binding) with copy / reveal affordances and the one-sentence
 *    allow-always explanation.
 * ③ 钩子 — no hooks route either: the `<dataDir>/hooks.json` path plus the
 *    load-once note (specs/hooks R1). No approval-policy section: no
 *    app-level policy is persisted (approvalPolicy is session-scoped).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@infinia/v2-ui'
import type { SandboxLevel } from '@infinia/v2-protocol'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { ACTION_BUTTON_CLASS, Hint, SettingsRow } from './controls.js'
import { useChatSettings, useSystemSettings, useWorkspaceBinding } from './queries.js'

const LEVELS: readonly SandboxLevel[] = ['read-only', 'workspace-write', 'full-access']

const TABLE_CLASS = 'mt-3 w-full border-collapse text-[length:var(--fs-13)]'
const TH_CLASS =
  'border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-3 py-2 text-left font-medium text-[color:var(--text-2)]'
const TD_CLASS = 'border border-[color:var(--border)] px-3 py-2 align-top text-[color:var(--text-2)]'

const PATH_CLASS =
  'min-w-0 flex-1 truncate rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg-subtle)] px-3 py-1.5 font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text-2)]'

const GROUP_TITLE_CLASS = 'mt-6 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]'

/** `<root>/.infinia/permissions.json`, or the bare relative path unbound. */
function rulesFilePath(rootPath: string | null | undefined): string {
  return rootPath ? `${rootPath}/.infinia/permissions.json` : '.infinia/permissions.json'
}

/** `<dataDir>/hooks.json`, or the bare file name without a data dir. */
function hooksFilePath(dataDir: string | null | undefined): string {
  return dataDir ? `${dataDir}/hooks.json` : 'hooks.json'
}

export function PermissionsPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const platform = usePlatform()
  const chat = useChatSettings(api)
  const system = useSystemSettings(api)
  const workspace = useWorkspaceBinding(api)

  const defaultLevel: SandboxLevel = chat.data?.defaultSandbox ?? 'workspace-write'
  const rulesPath = rulesFilePath(workspace.data?.rootPath)
  const hooksPath = hooksFilePath(system.data?.dataDir)
  const desktop = platform.capabilities().desktop

  const copyRulesPath = (): void => {
    platform
      .copyText(rulesPath)
      .then(() => {
        toast.success(t('app.settings.permissions.copied'))
      })
      .catch(() => {
        toast.error(t('app.settings.permissions.openFailed'))
      })
  }

  const openRulesFolder = (): void => {
    platform.revealInFolder(rulesPath).then((opened) => {
      if (!opened) toast.error(t('app.settings.permissions.openFailed'))
    })
  }

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the page's max-w-[720px] root is gone).
    <ContentColumn data-part="settings-column" data-page="settings-permissions" width="form">
      <h2 data-part="settings-group-title" className={GROUP_TITLE_CLASS}>
        {t('app.settings.permissions.sandbox.heading')}
      </h2>
      <p data-part="sandbox-current" className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
        {t('app.settings.permissions.sandbox.current', {
          level: t(`app.chat.sandbox.${defaultLevel}` as const),
        })}
      </p>
      <Hint>{t('app.settings.permissions.sandbox.hint')}</Hint>
      <table data-part="sandbox-table" className={TABLE_CLASS}>
        <thead>
          <tr>
            <th scope="col" className={TH_CLASS}>
              {t('app.settings.permissions.sandbox.level')}
            </th>
            <th scope="col" className={TH_CLASS}>
              {t('app.settings.permissions.sandbox.behavior')}
            </th>
          </tr>
        </thead>
        <tbody>
          {LEVELS.map((level) => (
            <tr key={level} data-sandbox-level={level}>
              <th scope="row" className={TH_CLASS}>
                {t(`app.chat.sandbox.${level}` as const)}
              </th>
              <td className={TD_CLASS}>{t(`app.settings.permissions.sandbox.desc.${level}` as const)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 data-part="settings-group-title" className={GROUP_TITLE_CLASS}>
        {t('app.settings.permissions.rules.heading')}
      </h2>
      <div className="mt-2">
        <SettingsRow label={t('app.settings.permissions.rules.file')} hint={t('app.settings.permissions.rules.hint')}>
          <div className="flex items-center gap-2">
            <code data-part="rules-path" className={PATH_CLASS}>
              {rulesPath}
            </code>
            {desktop ? (
              <button type="button" data-part="rules-open" onClick={openRulesFolder} className={ACTION_BUTTON_CLASS}>
                {t('app.settings.permissions.open')}
              </button>
            ) : null}
            <button type="button" data-part="rules-copy" onClick={copyRulesPath} className={ACTION_BUTTON_CLASS}>
              {t('app.settings.permissions.copy')}
            </button>
          </div>
        </SettingsRow>
      </div>
      <p data-part="rules-allow-always" className="mt-2 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
        {t('app.settings.permissions.rules.allowAlways')}
      </p>

      <h2 data-part="settings-group-title" className={GROUP_TITLE_CLASS}>
        {t('app.settings.permissions.hooks.heading')}
      </h2>
      <div className="mt-2">
        <SettingsRow label={t('app.settings.permissions.hooks.file')} hint={t('app.settings.permissions.hooks.hint')}>
          <code data-part="hooks-path" className={PATH_CLASS}>
            {hooksPath}
          </code>
        </SettingsRow>
      </div>
    </ContentColumn>
  )
}
