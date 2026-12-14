// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 上下文管理 card follows
// Cherry Studio's ContextManagementSettings.tsx (same rows, order, defaults
// and copy) — 〔2026-12-13 修订, specs/web R86〕the six rows are now WIRED to
// the settings document's `context` group (specs/settings R35; core semantics
// specs/context R5b/R6/R6b/R12/R25–R27): reads go through `useContextSettings`
// (a document without the group renders the defaults), every change PATCHes
// `{context:{…}}` deep-merged (only the changed field), and a failed save only
// toasts — the local choice stands. The compression model select renders
// "follow current model" (`null`) plus the synced models (`useAllModelsQuery`).
/*
 * The context management card of the general settings page (card U6).
 * Upstream renders the truncation / compression child rows only while the
 * master switch is on — its default is on, so they render here too; in
 * Infinia the rows stay interactive regardless (specs/context R25: the
 * message window and the tool-output budget are governed by the master
 * switch, not by the auto-compression child switch).
 */
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { ContextSettings } from '@infinia/v2-protocol'
import { DEFAULT_CONTEXT_SETTINGS } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { useAllModelsQuery, useContextSettings } from '../queries.js'
import { SettingDivider, SettingGroup } from '../appearance/primitives.js'
import { SelectRow, SwitchRow } from '../appearance/rows.js'
import { CardTitleWithHint, NumberFieldRow } from './rows.js'

/** Upstream defaults (preferenceSchemas.ts + contextSettings bounds) — the
 * protocol group's defaults; kept as the card's historical export name. */
export const CONTEXT_DEFAULTS = DEFAULT_CONTEXT_SETTINGS

const FOLLOW_MODEL = 'follow'

/** The card's local shape: `maxMessages` renders empty for unlimited. */
type CardState = {
  maxMessages: number | null
  enabled: boolean
  truncateThreshold: number | null
  compressEnabled: boolean
  compressThreshold: number | null
  compressModel: string | null
}

function cardStateOf(settings: ContextSettings): CardState {
  return {
    maxMessages: settings.maxMessages,
    enabled: settings.enabled,
    truncateThreshold: settings.truncateThreshold,
    compressEnabled: settings.compressEnabled,
    compressThreshold: settings.compressThreshold,
    compressModel: settings.compressModel,
  }
}

export function ContextManagementCard(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const settings = useContextSettings(api)
  const models = useAllModelsQuery(api)
  const [local, setLocal] = useState<CardState>(cardStateOf(DEFAULT_CONTEXT_SETTINGS))
  const loaded = settings.data

  // The fields follow the loaded document until the user edits them (the
  // query invalidation after a save re-renders the persisted value).
  useEffect(() => {
    if (loaded === undefined) return
    setLocal(cardStateOf(loaded))
  }, [loaded])

  /** PATCHes one deep-merged `context` field; failure keeps the local choice. */
  const persist = <K extends keyof ContextSettings>(field: K, value: ContextSettings[K]): void => {
    if (api === null) return
    api.settings
      .updateSettings({ context: { [field]: value } as Partial<ContextSettings> })
      .then((document) => {
        queryClient.setQueryData(SETTINGS_QUERY_KEY, document)
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }

  const commitMaxMessages = (value: number | null): void => {
    setLocal((current) => ({ ...current, maxMessages: value }))
    // Empty = unlimited (null); the field's min clamps commits to ≥ 1.
    if (value !== null) persist('maxMessages', value)
    else persist('maxMessages', null)
  }
  const commitTruncateThreshold = (value: number | null): void => {
    // Out-of-range values are refused by the server (R35) — keep the field as
    // typed and let the toast report it; a null draft restores the loaded value.
    if (value === null) {
      setLocal((current) => ({ ...current, truncateThreshold: loaded?.truncateThreshold ?? 50_000 }))
      return
    }
    setLocal((current) => ({ ...current, truncateThreshold: value }))
    persist('truncateThreshold', value)
  }
  const commitCompressThreshold = (value: number | null): void => {
    if (value === null) {
      setLocal((current) => ({ ...current, compressThreshold: loaded?.compressThreshold ?? 80 }))
      return
    }
    setLocal((current) => ({ ...current, compressThreshold: value }))
    persist('compressThreshold', value)
  }

  const modelOptions = [
    { value: FOLLOW_MODEL, label: t('app.settings.general.context.compressModelFollow') },
    ...(models.data ?? []).map((model) => ({ value: model.id, label: model.label === '' ? model.id : model.label })),
  ]
  const selectedModel = local.compressModel ?? FOLLOW_MODEL

  return (
    <SettingGroup testId="general-context-card">
      <CardTitleWithHint
        title={t('app.settings.general.sections.context')}
        hint={t('app.settings.general.context.scopeTip')}
      />
      <SettingDivider />
      <NumberFieldRow
        testId="general-context-max-messages"
        label={t('app.settings.general.context.maxMessages')}
        hint={t('app.settings.general.context.maxMessagesTip')}
        value={local.maxMessages}
        placeholder={t('app.settings.general.context.maxMessagesUnlimited')}
        min={1}
        step={1}
        onBlur={commitMaxMessages}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-context-enabled"
        label={t('app.settings.general.context.enabled')}
        hint={t('app.settings.general.context.enabledTip')}
        checked={local.enabled}
        disabled={api === null}
        onCheckedChange={(checked) => {
          setLocal((current) => ({ ...current, enabled: checked }))
          persist('enabled', checked)
        }}
      />
      {/* The child rows render because the upstream master switch defaults on. */}
      <SettingDivider />
      <NumberFieldRow
        label={t('app.settings.general.context.truncateThreshold')}
        hint={t('app.settings.general.context.truncateThresholdTip')}
        value={local.truncateThreshold}
        min={2_000}
        step={1}
        onBlur={commitTruncateThreshold}
      />
      <SettingDivider />
      <SwitchRow
        label={t('app.settings.general.context.compressEnabled')}
        hint={t('app.settings.general.context.compressEnabledTip')}
        checked={local.compressEnabled}
        disabled={api === null}
        onCheckedChange={(checked) => {
          setLocal((current) => ({ ...current, compressEnabled: checked }))
          persist('compressEnabled', checked)
        }}
      />
      <SettingDivider />
      <NumberFieldRow
        label={t('app.settings.general.context.compressThreshold')}
        hint={t('app.settings.general.context.compressThresholdTip')}
        value={local.compressThreshold}
        min={20}
        max={100}
        step={5}
        suffix="%"
        onBlur={commitCompressThreshold}
      />
      <SettingDivider />
      <SelectRow
        label={t('app.settings.general.context.compressModel')}
        value={selectedModel}
        options={modelOptions}
        disabled={api === null}
        className="w-80 max-w-full shrink-0"
        onValueChange={(value) => {
          const model = value === FOLLOW_MODEL ? null : value
          setLocal((current) => ({ ...current, compressModel: model }))
          persist('compressModel', model)
        }}
      />
    </SettingGroup>
  )
}
