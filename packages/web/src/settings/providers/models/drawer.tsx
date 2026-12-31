// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: trimmed port of upstream
// `ModelList/ModelDrawer/EditModelDrawer.tsx` + `AddModelFormPanel.tsx` — the
// drawer shell (right-side panel, 取消/保存 footer) and the form state /
// submit flow are kept; upstream's autosave queue, classification and
// endpoint controls and the multi-id batch add were dropped (specs/web
// R67/R68: one 保存 submits the COMPLETE `models` map). Card C12 (R70
// 〔2026-12-05 补〕) re-homed the R68 add mode onto the R51 add-model POST
// route: any valid free id is addable — the backend now derives the model
// view from the override (S-06 R28) — so a save in add mode POSTs
// `{id, …override}` to /providers/:id/models (409 duplicates stay inline
// errors client-side); edit mode still PATCHes the complete map. The data
// flow moved to the injected Api + onSaved cache callback; 恢复默认 re-homes
// the retired collapsible's reset (R20/E26). R169 ④〔2026-12-26 补〕re-homes
// upstream's price fields as the api-mode-only 价格区: two numeric legs with
// the currency unit, catalog prefill as a suggestion (catalog-pricing.ts),
// the pair/invalid inline errors, and `pricing` riding the same wholesale
// save paths (clearing both legs removes the key).
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { defaultCurrencyFor } from '../detail/billing.js'
import type { Api } from '@infinia/v2-client'
import type { Model, ModelOverride, Provider } from '@infinia/v2-protocol'
import { Drawer, DrawerContent, DrawerFooter, DrawerHeader, DrawerTitle } from '@infinia/v2-ui'

import { ACTION_BUTTON_CLASS, PRIMARY_BUTTON_CLASS } from '../../controls.js'
import { withoutModelOverride } from './derived.js'
import { catalogPrice, currencySymbol } from './catalog-pricing.js'
import {
  buildOverride,
  hasErrors,
  initialForm,
  normalizeModelId,
  validateForm,
  withModelOverride,
  type ModelFormErrors,
  type ModelFormState,
} from './purpose.js'
import { providerModelsQueryKey } from '../queries.js'
import {
  ModelCompatField,
  ModelDisplayNameField,
  ModelEffortField,
  ModelEnabledField,
  ModelIdField,
  ModelKindField,
  ModelLimitField,
  ModelPricingField,
  ModelReasoningField,
  parsePricingDraft,
} from './fields.js'

/** Which flow the drawer is open for; `null` = closed. */
export type ModelDrawerTarget = { mode: 'edit'; model: Model } | { mode: 'add' } | null

export interface ModelDrawerProps {
  provider: Provider
  /** Api seam; `null` disables saving. */
  api: Api | null
  /** The pane's synced model list — the R68 candidate pool and view facts. */
  models: readonly Model[]
  target: ModelDrawerTarget
  onClose(): void
  /** Called with the PATCH response so the page can refresh its cache. */
  onSaved(provider: Provider): void
}

/** The blank add draft (R68): everything inherit until the user types. */
const ADD_FORM: ModelFormState = {
  id: '',
  displayName: '',
  kind: 'chat',
  contextWindow: '',
  maxOutput: '',
  reasoning: 'inherit',
  effort: 'inherit',
  compat: [],
  enabled: true,
}

const BODY_CLASS = 'flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-2'

const FOOTER_ROW_CLASS = 'flex items-center justify-between gap-2'

const SAVE_ROW_CLASS = 'flex items-center justify-end gap-2'

const ERROR_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--danger)]'

/**
 * The per-model edit/add drawer (specs/web R67/R70, card C8/C12): edit
 * prefills the model's override (empty/inherit = the field stays out of the
 * stored entry), save PATCHES the COMPLETE `models` map with exactly the
 * target entry replaced, 恢复默认 deletes the entry; the add mode accepts any
 * valid free id (R70) and POSTs it to the R51 add-model route. Success closes
 * and invalidates the models query (the server re-derives `enabled`/`kind`);
 * failure keeps the draft with an inline error.
 */
export function ModelDrawer({
  provider,
  api,
  models,
  target,
  onClose,
  onSaved,
}: ModelDrawerProps): ReactNode {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ModelFormState>(ADD_FORM)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // R169 ④: the two price leg drafts and whether they currently hold the
  // catalog suggestion (whose hint disappears the moment the user edits).
  const [pricingInput, setPricingInput] = useState('')
  const [pricingOutput, setPricingOutput] = useState('')
  const [pricingPrefilled, setPricingPrefilled] = useState(false)
  const open = target !== null

  // The price section is an api-mode fact of the OWNING provider (R169 ④);
  // its resting currency follows the UI language like the billing card's
  // control does (R169 ③, 〔2026-12-26 修订〕).
  const billingApi = provider.billingMode === 'api'
  const currency = provider.currency ?? defaultCurrencyFor(i18n.language)

  // Every open rebuilds the draft from the target model (fresh values — the
  // override map may have changed since the last visit). While the drawer is
  // open it is modal: the override map only moves through this drawer's own
  // save (which closes right after), so the draft is never clobbered.
  useEffect(() => {
    if (target === null) return
    setForm(
      target.mode === 'edit'
        ? initialForm(target.model, provider.models?.[target.model.id])
        : ADD_FORM,
    )
    setFailed(false)
    setSaving(false)
    // R169 ④ prefill: a saved price opens verbatim; otherwise the bundled
    // catalog's price for this currency is a suggestion (hint on). No saved
    // price and no catalog entry (or a non-api provider) → empty fields. The
    // add mode opens with a blank id, so there is nothing to prefill from.
    const targetId = target.mode === 'edit' ? target.model.id : null
    const savedPricing = targetId !== null ? provider.models?.[targetId]?.pricing : undefined
    if (billingApi && targetId !== null && savedPricing === undefined) {
      const suggested = catalogPrice(targetId, currency)
      if (suggested !== null) {
        setPricingInput(String(suggested.input))
        setPricingOutput(String(suggested.output))
        setPricingPrefilled(true)
        return
      }
    }
    setPricingInput(savedPricing !== undefined ? String(savedPricing.input) : '')
    setPricingOutput(savedPricing !== undefined ? String(savedPricing.output) : '')
    setPricingPrefilled(false)
  }, [target, provider.models, billingApi, currency])

  const editModel = target?.mode === 'edit' ? target.model : null
  const syncedIds = new Set(models.map((model) => model.id))
  const overriddenIds = new Set(Object.keys(provider.models ?? {}))
  const candidates = models
    .filter((model) => !overriddenIds.has(model.id))
    .map((model) => model.id)
  const errors: ModelFormErrors = validateForm(form, {
    isAdd: editModel === null,
    syncedIds,
    overriddenIds,
  })
  const effective = editModel !== null ? provider.effectiveModels?.[editModel.id] : undefined
  const pricing = parsePricingDraft(pricingInput, pricingOutput)
  const pricingError = pricing.kind === 'error' ? pricing : undefined
  const unit = t('app.providers.models.drawer.pricing.unit', { symbol: currencySymbol(currency) })

  const patchModels = (nextModels: Record<string, ModelOverride>): void => {
    if (api === null || saving) return
    setSaving(true)
    setFailed(false)
    api.providers
      .updateProvider(provider.id, { models: nextModels })
      .then((saved) => {
        onSaved(saved)
        void queryClient.invalidateQueries({ queryKey: providerModelsQueryKey(provider.id) })
        onClose()
      })
      .catch(() => {
        // The drawer stays open with the draft so the user can retry.
        setFailed(true)
      })
      .finally(() => {
        setSaving(false)
      })
  }

  // R70: the add mode creates an override-backed custom model through the
  // R51 POST route (no complete-map PATCH); the provider cache gains exactly
  // that override locally, the models query refetches for the new view.
  const addModel = (modelId: string, override: ModelOverride): void => {
    if (api === null || saving) return
    setSaving(true)
    setFailed(false)
    api.providers
      .addProviderModel(provider.id, { id: modelId, ...override })
      .then(() => {
        onSaved({ ...provider, models: withModelOverride(provider, modelId, override) })
        void queryClient.invalidateQueries({ queryKey: providerModelsQueryKey(provider.id) })
        onClose()
      })
      .catch(() => {
        // The drawer stays open with the draft so the user can retry.
        setFailed(true)
      })
      .finally(() => {
        setSaving(false)
      })
  }

  // R169 ④: the form's price legs fold into the entry the same wholesale way
  // as every other field — valid legs ride as `pricing`, both legs cleared
  // remove the key. Outside api mode the section is not rendered, so a saved
  // price the form cannot display is carried over untouched, never dropped.
  const withPricing = (override: ModelOverride): ModelOverride => {
    if (!billingApi) {
      const saved = editModel !== null ? provider.models?.[editModel.id]?.pricing : undefined
      if (saved !== undefined) override.pricing = saved
      return override
    }
    if (pricing.kind === 'valid') override.pricing = pricing.pricing
    return override
  }

  const save = (): void => {
    if (api === null || saving || hasErrors(errors) || pricingError !== undefined) return
    if (editModel === null) {
      addModel(normalizeModelId(form.id), withPricing(buildOverride(form)))
      return
    }
    patchModels(withModelOverride(provider, editModel.id, withPricing(buildOverride(form))))
  }

  // R20/E26 re-homed: delete the entry, PATCH the remaining complete map.
  const reset = (): void => {
    if (editModel === null || provider.models?.[editModel.id] === undefined) return
    patchModels(withoutModelOverride(provider, editModel.id))
  }

  if (target === null) return null

  const title =
    editModel !== null
      ? t('app.providers.models.drawer.titleEdit', { model: editModel.label })
      : t('app.providers.models.drawer.titleAdd')

  return (
    <Drawer
      open={open}
      direction="right"
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DrawerContent data-part="model-edit-drawer">
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
        </DrawerHeader>
        <div className={BODY_CLASS}>
          <ModelIdField
            value={editModel !== null ? editModel.id : form.id}
            disabled={editModel !== null}
            suggestions={candidates}
            error={errors.id !== undefined ? errors.id : undefined}
            onChange={(id) => {
              setForm((current) => ({ ...current, id }))
            }}
          />
          <ModelDisplayNameField
            value={form.displayName}
            error={errors.displayName !== undefined ? errors.displayName : undefined}
            onChange={(displayName) => {
              setForm((current) => ({ ...current, displayName }))
            }}
          />
          <ModelKindField
            value={form.kind}
            onChange={(kind) => {
              setForm((current) => ({ ...current, kind }))
            }}
          />
          <ModelLimitField
            part="model-field-context"
            label={t('app.providers.models.drawer.contextWindow')}
            value={form.contextWindow}
            placeholder={
              editModel !== null ? t('app.providers.models.drawer.defaultValue', { value: editModel.contextWindow }) : ''
            }
            effective={effective !== undefined ? t('app.providers.models.drawer.effective', { value: effective.contextWindow }) : undefined}
            error={errors.contextWindow !== undefined}
            onChange={(contextWindow) => {
              setForm((current) => ({ ...current, contextWindow }))
            }}
          />
          <ModelLimitField
            part="model-field-max-output"
            label={t('app.providers.models.drawer.maxOutput')}
            value={form.maxOutput}
            placeholder={
              editModel !== null ? t('app.providers.models.drawer.defaultValue', { value: editModel.maxOutput }) : ''
            }
            effective={effective !== undefined ? t('app.providers.models.drawer.effective', { value: effective.maxOutput }) : undefined}
            error={errors.maxOutput !== undefined}
            onChange={(maxOutput) => {
              setForm((current) => ({ ...current, maxOutput }))
            }}
          />
          {/* R169 ④: the 价格区 renders only under an api-mode provider —
              never a greyed control. */}
          {billingApi ? (
            <div data-part="model-pricing" className="flex min-w-0 flex-col gap-1">
              <ModelPricingField
                leg="input"
                value={pricingInput}
                unit={unit}
                error={pricingError?.input}
                onChange={(value) => {
                  setPricingInput(value)
                  setPricingPrefilled(false)
                }}
              />
              <ModelPricingField
                leg="output"
                value={pricingOutput}
                unit={unit}
                error={pricingError?.output}
                onChange={(value) => {
                  setPricingOutput(value)
                  setPricingPrefilled(false)
                }}
              />
              {/* R169 ④: the catalog suggestion's hint — gone once edited. */}
              {pricingPrefilled ? (
                <p data-part="model-pricing-hint" className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {t('app.providers.models.drawer.pricing.prefillHint')}
                </p>
              ) : null}
            </div>
          ) : null}
          <ModelReasoningField
            value={form.reasoning}
            effective={
              effective !== undefined
                ? t('app.providers.models.drawer.effective', {
                    value: effective.reasoning ? t('app.providers.models.drawer.on') : t('app.providers.models.drawer.off'),
                  })
                : undefined
            }
            onChange={(reasoning) => {
              setForm((current) => ({ ...current, reasoning }))
            }}
          />
          <ModelEffortField
            value={form.effort}
            onChange={(effort) => {
              setForm((current) => ({ ...current, effort }))
            }}
          />
          <ModelCompatField
            checked={form.compat}
            onToggle={(rule) => {
              setForm((current) => ({
                ...current,
                compat: current.compat.includes(rule)
                  ? current.compat.filter((candidate) => candidate !== rule)
                  : [...current.compat, rule],
              }))
            }}
          />
          <ModelEnabledField
            checked={form.enabled}
            onChange={(enabled) => {
              setForm((current) => ({ ...current, enabled }))
            }}
          />
        </div>
        <DrawerFooter>
          {failed ? (
            <p data-part="model-drawer-error" className={ERROR_CLASS}>
              {t('app.providers.form.saveFailed')}
            </p>
          ) : null}
          <div className={FOOTER_ROW_CLASS}>
            {editModel !== null ? (
              <button
                type="button"
                data-part="model-reset"
                disabled={saving || provider.models?.[editModel.id] === undefined}
                onClick={reset}
                className={ACTION_BUTTON_CLASS}
              >
                {t('app.providers.models.drawer.reset')}
              </button>
            ) : null}
            <div className={SAVE_ROW_CLASS}>
              <button type="button" onClick={onClose} className={ACTION_BUTTON_CLASS}>
                {t('app.providers.models.drawer.cancel')}
              </button>
              <button type="button" disabled={api === null || saving || hasErrors(errors) || pricingError !== undefined} onClick={save} className={PRIMARY_BUTTON_CLASS}>
                {t('app.providers.models.drawer.save')}
              </button>
            </div>
          </div>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
