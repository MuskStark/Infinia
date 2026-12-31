/*
 * Default-model settings page (specs/web/SPEC.md R79〔2026-12-05 补, card
 * U3; 2026-12-13 修订, specs/settings R43〕; Cherry `ModelSettings.tsx` +
 * `DefaultModelSelector.tsx`, AGPL-3.0 design reference): one bordered card
 * titled 默认模型 with three rows — 默认助手模型 / 快速模型 / 翻译模型 —
 * each an icon + label + help tooltip on the left and the model selector on
 * the right. The 默认助手模型 selector is the field variant of the shared
 * ModelPicker and binds `chat.defaultModelId`; 快速模型 / 翻译模型 bind
 * `ext.models.quickModelId` / `ext.models.translateModelId` (the group is
 * PATCHed whole, merged over its stored sibling field). A save invalidates
 * the settings seam; a failure only toasts (the ChatSettingsPage
 * discipline). Cherry's 绘图模型 row is not rendered: this product has no
 * image generation. All copy is i18n. Card W-H (specs/web R167): an unset
 * role row's trigger reads 跟随默认（<默认模型名>） while a default model
 * exists (E290); the placeholder only returns once the default is unset too.
 * Card W-H2 (specs/web R169 ①): a fourth row 子代理模型 after 翻译模型
 * binding `ext.models.subagentModelId` through the same whole-group PATCH.
 * Its follow wording differs from R167 (specs/settings R44): the role's
 * `null` follows the session's own model, not the default assistant model —
 * the trigger reads 跟随会话模型 and the picker's first item carries the same
 * title with no model name. specs/economy R7b: a fifth row
 * 经济模式使用本地模型 right after it — a switch over
 * `ext.models.economyLocalModels` (specs/economy R10), patched whole-group
 * with the sibling roles kept, optimistic with rollback + toast (the R76
 * discipline); no disabled/grey state.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import { extensionGroup, type SettingsDocument, type UpdateSettingsBody } from '@infinia/v2-protocol'
import { Switch, Tooltip, useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../../app/ContentColumn.js'
import { patchExtensionGroup } from '../extGroups.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { ModelPicker } from '../../chat/header/ModelPicker.js'
import { useAllModelsQuery, useChatSettings, useModelRoles } from '../queries.js'
import { useProvidersQuery } from './queries.js'

/** The schema default a fresh document carries (agent settings service). */
const FALLBACK_DEFAULT_MODEL_ID: string | null = null

// Cherry SettingGroup card variant (R128 ③): 14px radius, no shadow,
// 16px/14px padding.
const CARD_CLASS = 'rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] px-4 py-3.5'
// Cherry SettingTitle (R128 ④): 14px/20 semibold.
const TITLE_CLASS = 'text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]'
// Cherry SettingRow (R128 ④): label left, control right, 32px rows;
// dividers between rows.
const ROW_CLASS = 'flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3'
const ROW_TITLE_CLASS = 'flex min-w-0 items-center gap-2 text-[length:var(--fs-14)] text-[color:var(--text)]'
const DIVIDER_CLASS = 'h-px bg-[color:var(--border)]'
// Cherry's control width for the default-model selectors.
const CONTROL_CLASS = 'w-[320px] max-w-full'

function StrokeGlyph({ children }: { children: ReactNode }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-4 w-4 shrink-0 text-[color:var(--text)]"
    >
      {children}
    </svg>
  )
}

/** Chat bubble — 默认助手模型. */
function AssistantIcon(): ReactNode {
  return (
    <StrokeGlyph>
      <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
      <path d="M8.5 10h.01M12 10h.01M15.5 10h.01" />
    </StrokeGlyph>
  )
}

/** Rocket — 快速模型. */
function QuickIcon(): ReactNode {
  return (
    <StrokeGlyph>
      <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z" />
      <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z" />
      <path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0" />
      <path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5" />
    </StrokeGlyph>
  )
}

/** Language glyph — 翻译模型. */
function TranslateIcon(): ReactNode {
  return (
    <StrokeGlyph>
      <path d="m5 8 6 6" />
      <path d="m4 14 6-6 2-3" />
      <path d="M2 5h12" />
      <path d="M7 2h1" />
      <path d="m22 22-5-10-5 10" />
      <path d="M14 18h6" />
    </StrokeGlyph>
  )
}

/** Fork glyph — 子代理模型 (R169 ①): one parent splitting into two branches. */
function SubagentIcon(): ReactNode {
  return (
    <StrokeGlyph>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M6 8.5v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
      <path d="M12 11.5V15.5" />
    </StrokeGlyph>
  )
}

/** Coin glyph — 经济模式使用本地模型 (specs/economy R7b): a slotted coin. */
function CoinIcon(): ReactNode {
  return (
    <StrokeGlyph>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v8" />
      <path d="M9.5 9.5h5" />
      <path d="M9.5 14.5h5" />
    </StrokeGlyph>
  )
}

/** Small circled question mark — the row help tooltip trigger. */
function HelpIcon(): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5 shrink-0 text-[color:var(--text-3)]"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  )
}

export interface DefaultModelPageProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

type RoleField = 'quickModelId' | 'translateModelId' | 'subagentModelId'

interface RowDef {
  id: string
  icon: ReactNode
  labelKey:
    | 'app.providers.default.assistant'
    | 'app.providers.default.quick'
    | 'app.providers.default.translate'
    | 'app.providers.default.subagent'
  hintKey:
    | 'app.providers.default.assistantHint'
    | 'app.providers.default.quickHint'
    | 'app.providers.default.translateHint'
    | 'app.providers.default.subagentHint'
  /** The `ext.models` field the row binds; absent for the default-model row. */
  role: RoleField | null
}

/** The four rows in Cherry's order (R79, R43; the fourth added by R169 ①). */
const ROWS: readonly RowDef[] = [
  {
    id: 'assistant',
    icon: <AssistantIcon />,
    labelKey: 'app.providers.default.assistant',
    hintKey: 'app.providers.default.assistantHint',
    role: null,
  },
  {
    id: 'quick',
    icon: <QuickIcon />,
    labelKey: 'app.providers.default.quick',
    hintKey: 'app.providers.default.quickHint',
    role: 'quickModelId',
  },
  {
    id: 'translate',
    icon: <TranslateIcon />,
    labelKey: 'app.providers.default.translate',
    hintKey: 'app.providers.default.translateHint',
    role: 'translateModelId',
  },
  {
    id: 'subagent',
    icon: <SubagentIcon />,
    labelKey: 'app.providers.default.subagent',
    hintKey: 'app.providers.default.subagentHint',
    role: 'subagentModelId',
  },
]

export function DefaultModelPage({ api: apiProp }: DefaultModelPageProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const queryClient = useQueryClient()
  const chat = useChatSettings(api)
  const models = useAllModelsQuery(api)
  const providers = useProvidersQuery(api)

  const defaultModelId = chat.data?.defaultModelId ?? FALLBACK_DEFAULT_MODEL_ID
  // The role group merged over its defaults (R43); absent until the document loads.
  const rolesQuery = useModelRoles(api)
  const roles = rolesQuery.data
  const modelList = models.data ?? []
  const providerList = providers.data?.items ?? []

  // Card W-H (specs/web R167): the role rows' follow display — an unset role
  // trigger reads 「跟随默认（<默认模型名>）」 while a default model exists
  // (E290 ①); the 「请选择模型」 placeholder only returns once the default is
  // unset too (E290 ③). The label resolves from the same model list the
  // picker renders (`labelOf` semantics).
  const followLabel =
    defaultModelId !== null
      ? t('app.chat.picker.model.followDefaultWith', {
          model: modelList.find((candidate) => candidate.id === defaultModelId)?.label ?? defaultModelId,
        })
      : null

  // R169 ①: the subagent row's follow wording — 跟随会话模型, no model name,
  // in the trigger and as the picker's first item, because the role's `null`
  // follows the session's own model rather than the default assistant model.
  const subagentFollow = t('app.providers.default.subagentFollow')

  /** Persists the default model; a failure keeps the cached value + toasts. */
  const persist = (patch: UpdateSettingsBody): void => {
    if (api === null) return
    api.settings
      .updateSettings(patch)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.chat.saveFailed'))
      })
  }

  /** Replaces `ext.models` with the stored group plus the changed role (R43).
   *  Card V-F: `null` clears the role (the `ext.models` fields are nullable). */
  const persistRole = (field: RoleField, modelId: string | null): void => {
    const stored = roles
    if (api === null || stored === undefined) return
    patchExtensionGroup(api, 'ext.models', { ...stored, [field]: modelId })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.chat.saveFailed'))
      })
  }

  // specs/economy R7b (specs/economy R10, the R76 discipline): the
  // economy-local switch flips `ext.models.economyLocalModels` through the
  // whole-group PATCH, siblings kept. The cached document flips first so the
  // switch moves at once; a failure restores it and toasts — the switch
  // never renders disabled (R7b: no grey control).
  const persistEconomyLocal = (value: boolean): void => {
    const stored = roles
    if (api === null || stored === undefined) return
    const previous = queryClient.getQueryData<SettingsDocument>(SETTINGS_QUERY_KEY)
    queryClient.setQueryData<SettingsDocument>(SETTINGS_QUERY_KEY, (current) => {
      if (current === undefined) return current
      const group = extensionGroup(current, 'ext.models') ?? {}
      return { ...current, 'ext.models': { ...group, economyLocalModels: value } } as SettingsDocument
    })
    patchExtensionGroup(api, 'ext.models', { ...stored, economyLocalModels: value })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        if (previous !== undefined) queryClient.setQueryData(SETTINGS_QUERY_KEY, previous)
        toast.error(t('app.settings.chat.saveFailed'))
      })
  }

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the card's max-w-[720px] is gone — the
    // column now sets the width).
    <ContentColumn data-part="settings-column" data-page="settings-default-model" width="form">
      <div data-part="default-model-card" className={CARD_CLASS}>
        {/* R101 (card U5): no page-level heading — this is the card's own
            title (Cherry SettingTitle, in the reference screenshot), kept
            visible but demoted from h1 like the sibling cards' titles. */}
        <h2 data-part="default-model-title" className={TITLE_CLASS}>
          {t('app.settings.nav.defaultModel')}
        </h2>
        <div className="mt-1">
          {ROWS.map((row, index) => (
            <div key={row.id}>
              {index > 0 ? <div data-part="default-model-divider" className={DIVIDER_CLASS} /> : null}
              <div data-part="default-model-row" data-row={row.id} className={ROW_CLASS}>
                <div className={ROW_TITLE_CLASS}>
                  {row.icon}
                  <span>{t(row.labelKey)}</span>
                  <Tooltip content={t(row.hintKey)}>
                    <span
                      tabIndex={0}
                      role="img"
                      aria-label={t(row.hintKey)}
                      data-part="default-model-help"
                      className="inline-flex cursor-help items-center"
                    >
                      <HelpIcon />
                    </span>
                  </Tooltip>
                </div>
                <div className={CONTROL_CLASS}>
                  <ModelPicker
                    models={modelList}
                    providers={providerList}
                    value={row.role === null ? defaultModelId : (roles?.[row.role] ?? null)}
                    defaultModelId={defaultModelId}
                    variant="field"
                    // R169 ①: the subagent row's unset trigger reads
                    // 跟随会话模型 in both default states (followLabel covers
                    // the default-set branch, placeholder the unset one), and
                    // unsetLabel drops the follow item's second line — the
                    // role's null names no model (it rides the session).
                    placeholder={row.id === 'subagent' ? subagentFollow : t('app.providers.default.placeholder')}
                    followLabel={
                      row.id === 'subagent'
                        ? subagentFollow
                        : row.role !== null
                          ? (followLabel ?? undefined)
                          : undefined
                    }
                    {...(row.id === 'subagent' ? { unsetLabel: subagentFollow, followAlways: true } : {})}
                    onChange={(modelId) => {
                      if (row.role === null) persist({ chat: { defaultModelId: modelId } })
                      else persistRole(row.role, modelId)
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
          {/* specs/economy R7b: the fifth row right after 子代理模型 — a
              switch over `ext.models.economyLocalModels`, the same card/row
              styling, always enabled. */}
          <div>
            <div data-part="default-model-divider" className={DIVIDER_CLASS} />
            <div data-part="default-model-row" data-row="economy-local" className={ROW_CLASS}>
              <div className={ROW_TITLE_CLASS}>
                <CoinIcon />
                <span>{t('app.providers.default.economyLocal')}</span>
                <Tooltip content={t('app.providers.default.economyLocalHint')}>
                  <span
                    tabIndex={0}
                    role="img"
                    aria-label={t('app.providers.default.economyLocalHint')}
                    data-part="default-model-help"
                    className="inline-flex cursor-help items-center"
                  >
                    <HelpIcon />
                  </span>
                </Tooltip>
              </div>
              <Switch
                aria-label={t('app.providers.default.economyLocal')}
                checked={roles?.economyLocalModels ?? false}
                onCheckedChange={persistEconomyLocal}
              />
            </div>
          </div>
        </div>
      </div>
    </ContentColumn>
  )
}
