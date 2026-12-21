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
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import type { UpdateSettingsBody } from '@infinia/v2-protocol'
import { Tooltip, useToast } from '@infinia/v2-ui'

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

type RoleField = 'quickModelId' | 'translateModelId'

interface RowDef {
  id: string
  icon: ReactNode
  labelKey: 'app.providers.default.assistant' | 'app.providers.default.quick' | 'app.providers.default.translate'
  hintKey:
    | 'app.providers.default.assistantHint'
    | 'app.providers.default.quickHint'
    | 'app.providers.default.translateHint'
  /** The `ext.models` field the row binds; absent for the default-model row. */
  role: RoleField | null
}

/** The three rows in Cherry's order (R79, R43). */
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
                    placeholder={t('app.providers.default.placeholder')}
                    followLabel={row.role !== null ? (followLabel ?? undefined) : undefined}
                    onChange={(modelId) => {
                      if (row.role === null) persist({ chat: { defaultModelId: modelId } })
                      else persistRole(row.role, modelId)
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ContentColumn>
  )
}
