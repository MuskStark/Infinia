/*
 * One provider's detail pane (specs/web/SPEC.md R13 card W2, R15–R19
 * card W4, R50–R52 card C3〔2026-12-04 补〕, R59/R60 cards C4/C5 and
 * R63–R65 card C7〔2026-12-05 补〕, R69 card C10, R70 card C12; the U3
 * revision R76–R78〔2026-12-05 补〕): the static header row (name · collapse
 * icon · enable switch, R76) over a body that dims while the provider is
 * disabled (R51) and stacks — the masked API-key row with its 获取密钥
 * link, eye, pencil and the 检测 probe (R77, detail/api-key +
 * ConnectionTest), the API 地址 field whose label row's 添加地址 opens the
 * custom headers drawer (R78, detail/api-host + R60 drawer), then the
 * 模型 section: the header row (检查模型 / 搜索 / 筛选 / 展开 icons, the
 * 同步模型 button with its refresh glyph and the ＋ add button, R78) over
 * the ported model list (R63–R65, models/) whose enable switches PATCH the
 * COMPLETE `models` map with rollback+toast, whose capability tabs show
 * only while 筛选 is open, and whose empty state carries the 请选择模型
 * block with the 同步默认模型 entry that opens the same sync drawer
 * (R78). 〔2026-12-05 补，R66 card C9〕the 同步模型 button opens the
 * sync-preview drawer (detail/sync) — the direct sync and its old inline
 * failure line are gone. 〔2026-12-26 补，R169 ③〕the 计费 card (detail/billing)
 * sits between the connection block and the model section. The R14/R20
 * 模型高级设置 collapsible is gone —
 * its fields re-home in the C8 edit drawer. The old actions row, the type/
 * key subtitle line and the divider are gone (R78); the detail header's
 * 「…」 menu moved to the list rows (R55) and renaming to the editor
 * drawer (R62).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import type { Model, ModelList as ModelListEnvelope, ModelOverride, Provider } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { ApiHostField } from './detail/api-host.js'
import { ProviderBillingCard } from './detail/billing.js'
import { ProviderHeader } from './detail/header.js'
import { ApiKeyField } from './detail/api-key.js'
import { HeadersDrawer } from './detail/headers.js'
import { ModelCheckDialog } from './detail/health/dialog.js'
import { useModelHealthCheck } from './detail/health/use-health-check.js'
import { SyncDrawer } from './detail/sync/drawer.js'
import { ConnectionTestButton, useConnectionTest } from './ConnectionTest.js'
import { withGroupEnabled, withModelEnabled, withoutModelOverride } from './models/derived.js'
import { ModelList } from './models/list.js'
import { ModelDrawer, type ModelDrawerTarget } from './models/drawer.js'
import { PROVIDERS_QUERY_KEY, providerModelsQueryKey, useProviderModelsQuery } from './queries.js'

export interface ProviderDetailProps {
  provider: Provider
  /** Called after any save so the page can refresh its selection. */
  onSaved(provider: Provider): void
  /** Called after the DELETE succeeded so the page can drop the provider. */
  onRemoved(providerId: string): void
}

const HEADING_CLASS = 'm-0 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]'

// R51: while the provider is disabled the body below the header is dimmed
// and non-interactive; the header row itself stays usable to re-enable.
const BODY_CLASS = 'mt-4'
const BODY_DISABLED_CLASS = `${BODY_CLASS} pointer-events-none opacity-50`

// R78: the model-section header row's small icon buttons and the right-side
// outline controls (Cherry `modelListClasses` header icon metrics).
const HEADER_ICON_CLASS =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 ' +
  'bg-transparent p-0 text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] disabled:pointer-events-none disabled:opacity-30 focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4'
const SYNC_CLASS =
  'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-50 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-3.5 [&_svg]:w-3.5'
const ADD_CLASS =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4'

function StrokeGlyph({ children, className }: { children: ReactNode; className?: string | undefined }): ReactNode {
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
      className={className}
    >
      {children}
    </svg>
  )
}

/** Stroke pulse for the 检查模型 entry (web draws its icons locally). */
function PulseIcon() {
  return (
    <StrokeGlyph>
      <path d="M3 12h4l2.5-7 4 14 2.5-7h5" />
    </StrokeGlyph>
  )
}

/** Stroke magnifier for the (unwired) list search entry. */
function SearchGlyph() {
  return (
    <StrokeGlyph>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </StrokeGlyph>
  )
}

/** Stroke funnel for the filter toggle. */
function FilterGlyph() {
  return (
    <StrokeGlyph>
      <path d="M4 5h16l-6.5 8v5.5L10.5 21v-8L4 5Z" />
    </StrokeGlyph>
  )
}

/** Stroke double chevron for the (unwired) collapse-all entry. */
function CollapseAllGlyph() {
  return (
    <StrokeGlyph>
      <path d="m7 9 5-5 5 5" />
      <path d="m7 15 5 5 5-5" />
    </StrokeGlyph>
  )
}

/** Stroke refresh for the 同步模型 button. */
function RefreshIcon() {
  return (
    <StrokeGlyph>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20 3v5h-5" />
    </StrokeGlyph>
  )
}

/** Stroke plus for the add-model button. */
function PlusGlyph() {
  return (
    <StrokeGlyph>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </StrokeGlyph>
  )
}

export function ProviderDetail({ provider, onSaved, onRemoved }: ProviderDetailProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const contextApi = useOptionalApi()
  const api = contextApi
  const queryClient = useQueryClient()
  /** R66: the sync-preview drawer's open state. */
  const [syncOpen, setSyncOpen] = useState(false)
  /** R60/R78: the custom headers drawer's open state (添加地址 opens it). */
  const [headersOpen, setHeadersOpen] = useState(false)
  /** R78: the model list's capability tabs render while the filter is open. */
  const [filterOpen, setFilterOpen] = useState(false)
  /** R65: model ids with a models PATCH in flight (their switches disable). */
  const [pendingToggles, setPendingToggles] = useState<ReadonlySet<string>>(new Set())
  /** R67/R68: the per-model drawer's open target (edit that model / add). */
  const [modelDrawer, setModelDrawer] = useState<ModelDrawerTarget>(null)
  /** R69: the 检查模型 dialog's open state. */
  const [checkOpen, setCheckOpen] = useState(false)

  const modelsQuery = useProviderModelsQuery(api, provider.id)
  const models = modelsQuery.data?.items ?? []
  const disabled = provider.enabled === false

  // R69: the page-session health controller — the dialog, the 检测
  // piggyback and the model rows share this one state (never persisted).
  const health = useModelHealthCheck(provider.id, api)
  // R69/E147: the first ENABLED model the 检测 piggyback targets.
  const firstEnabledModelId = models.find((model) => model.enabled !== false)?.id
  // R77: the probe lives in the key row (button) and below it (result).
  const connectionTest = useConnectionTest({
    providerId: provider.id,
    api,
    ...(firstEnabledModelId !== undefined ? { firstModelId: firstEnabledModelId } : {}),
    onCheckModel: health.checkOne,
    ...(firstEnabledModelId !== undefined
      ? { modelResult: health.resultOf(firstEnabledModelId) }
      : {}),
  })

  // R66: the applied sync response replaces the models cache wholesale (the
  // old direct sync's success flow); the drawer owns the failure display.
  const handleSyncApplied = (list: ModelListEnvelope): void => {
    queryClient.setQueryData(providerModelsQueryKey(provider.id), list)
    void queryClient.invalidateQueries({ queryKey: PROVIDERS_QUERY_KEY })
  }

  // R65: one PATCH with the COMPLETE `models` map (S-15 R43 wholesale
  // replace), optimistically flipping `enabled` on the touched models in the
  // models cache (R58 key) and the provider cache; failures roll both back
  // and only toast; success invalidates the models query so the server's
  // re-derived `enabled`/`kind` land (R36 outlet).
  const patchModels = (
    next: Record<string, ModelOverride>,
    optimistic: readonly { id: string; enabled: boolean }[],
  ): void => {
    if (api === null || pendingToggles.size > 0) return
    setPendingToggles(new Set(optimistic.map((entry) => entry.id)))
    const modelsKey = providerModelsQueryKey(provider.id)
    const previousModels = queryClient.getQueryData<ModelListEnvelope>(modelsKey)
    if (previousModels !== undefined) {
      queryClient.setQueryData<ModelListEnvelope>(modelsKey, {
        ...previousModels,
        items: previousModels.items.map((model) => {
          const hit = optimistic.find((entry) => entry.id === model.id)
          return hit !== undefined ? { ...model, enabled: hit.enabled } : model
        }),
      })
    }
    onSaved({ ...provider, models: next })
    api.providers
      .updateProvider(provider.id, { models: next })
      .then((saved) => {
        onSaved(saved)
        void queryClient.invalidateQueries({ queryKey: modelsKey })
      })
      .catch(() => {
        if (previousModels !== undefined) queryClient.setQueryData(modelsKey, previousModels)
        onSaved(provider)
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setPendingToggles(new Set())
      })
  }

  const toggleModel = (model: Model, enabled: boolean): void => {
    patchModels(withModelEnabled(provider, model.id, enabled), [{ id: model.id, enabled }])
  }

  const toggleGroup = (groupModels: readonly Model[], enabled: boolean): void => {
    patchModels(withGroupEnabled(provider, groupModels.map((model) => model.id), enabled), groupModels.map((model) => ({ id: model.id, enabled })))
  }

  // R67: the per-model edit drawer (the R14/R20 advanced fields re-homed).
  const editModel = (model: Model): void => {
    setModelDrawer({ mode: 'edit', model })
  }

  // R70〔2026-12-05 补, card C12〕: remove a custom model — DELETE …/models/
  // :modelId (S-15 R51) drops the override; the provider cache loses exactly
  // that entry and the models query refetches (the custom row disappears).
  // Failures only toast (the row stays as-is).
  const removeModel = (model: Model): void => {
    if (api === null) return
    api.providers
      .removeProviderModel(provider.id, model.id)
      .then(() => {
        onSaved({ ...provider, models: withoutModelOverride(provider, model.id) })
        void queryClient.invalidateQueries({ queryKey: providerModelsQueryKey(provider.id) })
      })
      .catch(() => {
        toast.error(t('app.providers.form.saveFailed'))
      })
  }

  return (
    <div data-part="provider-detail" data-provider-id={provider.id} className="min-w-0 flex-1">
      {/* R50/R76: the static header row (name · collapse · enable switch). */}
      <ProviderHeader key={provider.id} provider={provider} api={api} onSaved={onSaved} />

      {/* R51: everything below the header belongs to the dimmable body. */}
      <div
        data-part="provider-body"
        aria-disabled={disabled}
        className={disabled ? BODY_DISABLED_CLASS : BODY_CLASS}
      >
        {/* R77: the key row with its 获取密钥 link, eye, pencil and the 检测
            probe; the probe's result renders below the row. */}
        <ApiKeyField
          key={provider.id}
          provider={provider}
          api={api}
          onSaved={onSaved}
          testSlot={<ConnectionTestButton testing={connectionTest.testing} run={connectionTest.run} />}
          testResult={connectionTest.result}
        />

        {/* R52/R78: the API 地址 field; its label row's 添加地址 opens the
            R60 custom headers drawer. */}
        <div className="mt-5">
          <ApiHostField
            key={provider.id}
            provider={provider}
            api={api}
            onSaved={onSaved}
            onOpenRequestConfig={() => {
              setHeadersOpen(true)
            }}
          />
        </div>

        {/* R169 ③〔2026-12-26 补〕: the 计费 card sits between the connection
            block and the model section — the billing-mode segments, the
            api-only currency row and the api-only spend note, saved with the
            header switch's optimistic PATCH discipline. */}
        <div className="mt-5">
          <ProviderBillingCard provider={provider} api={api} onSaved={onSaved} />
        </div>

        {/* R60: the custom headers drawer portals over the pane; its save
            PATCHes the complete desired map and refreshes via onSaved. */}
        <HeadersDrawer
          provider={provider}
          api={api}
          open={headersOpen}
          onClose={() => {
            setHeadersOpen(false)
          }}
          onSaved={onSaved}
        />

        {/* R66: the sync-preview drawer; apply replaces the models cache and
            invalidates the provider list (the old direct-sync flow). The
            同步模型 button (R78) and the empty state's 同步默认模型 (R78)
            share it. */}
        <SyncDrawer
          provider={provider}
          api={api}
          open={syncOpen}
          onClose={() => {
            setSyncOpen(false)
          }}
          onApplied={handleSyncApplied}
        />

        {/* R78: the 模型 section header — the 检查模型 dialog entry, the
            unwired search/collapse entries, the 筛选 toggle; at the right
            the sync button (refresh glyph) and the ＋ add entry. */}
        <div className="mt-6 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-0.5">
            <h3 data-part="models-heading" className={`${HEADING_CLASS} mr-1`}>
              {t('app.providers.models.heading')}
            </h3>
            {/* R69: opens the 检查模型 dialog (results persist in the hook). */}
            <button
              type="button"
              data-part="models-check"
              aria-label={t('app.providers.health.button')}
              disabled={api === null || models.length === 0}
              onClick={() => {
                setCheckOpen(true)
              }}
              className={HEADER_ICON_CLASS}
            >
              <PulseIcon />
            </button>
            {/* R78: Cherry's list-search entry — no Infinia counterpart yet,
                rendered 1:1 and disabled. */}
            <button
              type="button"
              data-part="models-search"
              aria-label={t('app.providers.models.search')}
              disabled
              className={HEADER_ICON_CLASS}
            >
              <SearchGlyph />
            </button>
            <button
              type="button"
              data-part="models-filter"
              aria-label={t('app.providers.models.filter')}
              aria-pressed={filterOpen}
              disabled={models.length === 0}
              onClick={() => {
                setFilterOpen((open) => !open)
              }}
              className={HEADER_ICON_CLASS}
            >
              <FilterGlyph />
            </button>
            {/* R78: Cherry's collapse-all entry — no Infinia counterpart yet,
                rendered 1:1 and disabled. */}
            <button
              type="button"
              data-part="models-collapse-all"
              aria-label={t('app.providers.models.collapseAll')}
              disabled
              className={HEADER_ICON_CLASS}
            >
              <CollapseAllGlyph />
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* R66/R78: opens the preview drawer instead of posting the sync
                directly; the refresh glyph rides the label (R78). */}
            <button
              type="button"
              data-part="provider-sync"
              disabled={api === null}
              onClick={() => {
                setSyncOpen(true)
              }}
              className={SYNC_CLASS}
            >
              <RefreshIcon />
              {t('app.setup.model.sync')}
            </button>
            {/* R68/R70: the add entry is always usable (any valid free id
                POSTs to the R51 add-model route). */}
            <button
              type="button"
              data-part="models-add"
              aria-label={t('app.providers.models.add')}
              disabled={api === null}
              onClick={() => {
                setModelDrawer({ mode: 'add' })
              }}
              className={ADD_CLASS}
            >
              <PlusGlyph />
            </button>
          </div>
        </div>
        <div className="mt-1">
          {/* R63–R65/R78: the ported model list — capability tabs only while
              the filter is open, rows with the health dot + per-row 检查, and
              the compact empty state with 同步默认模型. */}
          <ModelList
            provider={provider}
            models={models}
            disabled={api === null}
            pendingModelIds={pendingToggles}
            healthStatusOf={health.resultOf}
            onToggleModel={toggleModel}
            onToggleGroup={toggleGroup}
            onEditModel={editModel}
            onCheckModel={(model) => {
              health.checkOne(model.id)
            }}
            onRemoveModel={removeModel}
            filterOpen={filterOpen}
            hasApiKey={provider.hasApiKey !== false}
            onSyncModels={() => {
              setSyncOpen(true)
            }}
          />
        </div>
        {/* R69: the 检查模型 dialog; close keeps the page-session results. */}
        <ModelCheckDialog
          open={checkOpen}
          onClose={() => {
            setCheckOpen(false)
          }}
          models={models}
          health={health}
        />
        {/* R67/R68: the per-model edit/add drawer over the pane. */}
        <ModelDrawer
          provider={provider}
          api={api}
          models={models}
          target={modelDrawer}
          onClose={() => {
            setModelDrawer(null)
          }}
          onSaved={onSaved}
        />
      </div>
    </div>
  )
}
