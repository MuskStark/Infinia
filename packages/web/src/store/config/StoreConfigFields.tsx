/*
 * The three fields that point the app at a cloud service (specs/store R1;
 * specs/web R134「云服务」卡 and R136 商店设置对话框 — card R10, main-agent
 * owned so the dialog and the account page cannot drift apart). The fields
 * are controlled: the surface keeps the draft and renders its own save
 * button; `useSaveStoreConfig` owns the request, the per-field error mapping
 * and the success toast. A refusal is named by the field it concerns, or as
 * one generic line — the server's English developer message is never shown.
 */
import { useCallback, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ApiError } from '@infinia/v2-client'
import type { StoreConfig, UpdateStoreConfigBody } from '@infinia/v2-protocol'
import { Switch, useToast } from '@infinia/v2-ui'

import { useApi } from '../../chat/session/api.js'

/** The form's editable copy of a {@link StoreConfig}. */
export interface StoreConfigDraft {
  url: string
  storeKey: string
  allowPrivate: boolean
}

/** Where a refusal is shown: under the field it concerns, or above the form. */
export type StoreConfigErrorField = 'url' | 'storeKey' | 'form'
export type StoreConfigErrors = Partial<Record<StoreConfigErrorField, string>>

/** The draft a saved configuration starts from. */
export function draftOf(config: StoreConfig): StoreConfigDraft {
  return { url: config.url, storeKey: config.storeKey, allowPrivate: config.allowPrivate }
}

/**
 * The patch body for a draft against the saved configuration: only the
 * fields that changed, or `null` when nothing did (nothing to send).
 */
export function patchOf(draft: StoreConfigDraft, current: StoreConfig): UpdateStoreConfigBody | null {
  const patch: UpdateStoreConfigBody = {}
  if (draft.url !== current.url) patch.url = draft.url
  if (draft.storeKey !== current.storeKey) patch.storeKey = draft.storeKey
  if (draft.allowPrivate !== current.allowPrivate) patch.allowPrivate = draft.allowPrivate
  return Object.keys(patch).length === 0 ? null : patch
}

/** The `path` of an error envelope's details, when it names a field. */
function fieldPathOf(details: unknown): string | null {
  if (typeof details !== 'object' || details === null) return null
  const path = (details as { path?: unknown }).path
  return typeof path === 'string' ? path : null
}

/** A refused save, as the lines the form shows. */
function refusalOf(error: unknown, t: TFunction): StoreConfigErrors {
  if (error instanceof ApiError && error.code === 'INVALID_BODY') {
    const path = fieldPathOf(error.details)
    if (path === 'url') return { url: t('app.storeConfig.error.url') }
    if (path === 'storeKey') return { storeKey: t('app.storeConfig.error.storeKey') }
  }
  return { form: t('app.storeConfig.error.generic') }
}

export type SaveStoreConfigResult =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'saved'; readonly config: StoreConfig }
  | { readonly kind: 'refused' }

export interface SaveStoreConfig {
  /** The lines of the last refused save; empty before one and after the next attempt starts. */
  errors: StoreConfigErrors
  saving: boolean
  /** Sends only what changed; toasts on success and names the refusal on failure. */
  save: (draft: StoreConfigDraft, current: StoreConfig) => Promise<SaveStoreConfigResult>
  clearErrors: () => void
}

export function useSaveStoreConfig(): SaveStoreConfig {
  const { t } = useTranslation()
  const api = useApi()
  const toast = useToast()
  const [errors, setErrors] = useState<StoreConfigErrors>({})
  const [saving, setSaving] = useState(false)

  const clearErrors = useCallback(() => setErrors({}), [])
  const save = useCallback<SaveStoreConfig['save']>(
    async (draft, current) => {
      const patch = patchOf(draft, current)
      if (patch === null) return { kind: 'unchanged' }
      setErrors({})
      setSaving(true)
      try {
        const config = await api.store.updateConfig(patch)
        toast.success(t('app.storeConfig.saved'))
        return { kind: 'saved', config }
      } catch (error) {
        setErrors(refusalOf(error, t))
        return { kind: 'refused' }
      } finally {
        setSaving(false)
      }
    },
    [api, t, toast],
  )

  return { errors, saving, save, clearErrors }
}

export interface StoreConfigFieldsProps {
  value: StoreConfigDraft
  onChange: (next: StoreConfigDraft) => void
  /** Already-localized lines from {@link useSaveStoreConfig}. */
  errors?: StoreConfigErrors | undefined
  disabled?: boolean | undefined
}

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium leading-5 text-[color:var(--text)]'
const HINT_CLASS = 'text-[length:var(--fs-12)] leading-[18px] text-[color:var(--text-3)]'
const ERROR_CLASS = 'text-[length:var(--fs-12)] leading-[18px] text-[color:var(--danger)]'
const FIELD_CLASS = 'flex min-w-0 flex-col gap-1.5'
const INPUT_CLASS =
  'h-8 w-full min-w-0 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const TEXTAREA_CLASS =
  'min-h-[88px] w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 py-2 font-[family-name:var(--mono)] text-[length:var(--fs-12)] leading-5 text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'
const INVALID_CLASS = 'border-[color:var(--danger)]'
const TOGGLE_CLASS =
  'h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 text-[length:var(--fs-12)] font-medium text-[color:var(--accent)] hover:bg-[color:var(--accent-soft)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

/**
 * Server address, the private-address switch and the (folded) store public
 * keys. The keys open on their own when a custom set is already configured.
 */
export function StoreConfigFields({ value, onChange, errors, disabled = false }: StoreConfigFieldsProps): ReactNode {
  const { t } = useTranslation()
  const urlId = useId()
  const switchId = useId()
  const keysId = useId()
  const keysRegionId = useId()
  const [keysOpen, setKeysOpen] = useState(value.storeKey !== '')
  const urlInvalid = errors?.url !== undefined
  const keyInvalid = errors?.storeKey !== undefined
  // The toggle's visible word alone ("展开") names nothing: the accessible
  // name carries the row's label before it, so voice control can find it.
  const toggleLabel = keysOpen ? t('app.storeConfig.storeKey.hide') : t('app.storeConfig.storeKey.show')

  return (
    <div data-part="store-config-fields" className="flex min-w-0 flex-col gap-4">
      {errors?.form !== undefined ? (
        <p role="alert" data-part="store-config-error-form" className={ERROR_CLASS}>
          {errors.form}
        </p>
      ) : null}

      <div className={FIELD_CLASS}>
        <label htmlFor={urlId} className={LABEL_CLASS}>
          {t('app.storeConfig.url.label')}
        </label>
        <input
          id={urlId}
          data-part="store-config-url"
          type="text"
          value={value.url}
          placeholder={t('app.storeConfig.url.placeholder')}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={urlInvalid}
          onChange={(event) => onChange({ ...value, url: event.target.value })}
          className={urlInvalid ? `${INPUT_CLASS} ${INVALID_CLASS}` : INPUT_CLASS}
        />
        {errors?.url !== undefined ? (
          <p role="alert" data-part="store-config-error-url" className={ERROR_CLASS}>
            {errors.url}
          </p>
        ) : null}
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={switchId} className={LABEL_CLASS}>
            {t('app.storeConfig.allowPrivate.label')}
          </label>
          <p className={HINT_CLASS}>{t('app.storeConfig.allowPrivate.hint')}</p>
        </div>
        <Switch
          id={switchId}
          data-part="store-config-allow-private"
          checked={value.allowPrivate}
          disabled={disabled}
          onCheckedChange={(checked: boolean) => onChange({ ...value, allowPrivate: checked })}
        />
      </div>

      <div className={FIELD_CLASS}>
        <div className="flex min-h-6 items-center justify-between gap-4">
          <span id={keysId} className={LABEL_CLASS}>
            {t('app.storeConfig.storeKey.label')}
          </span>
          <button
            type="button"
            data-part="store-config-keys-toggle"
            aria-expanded={keysOpen}
            aria-controls={keysRegionId}
            aria-label={`${t('app.storeConfig.storeKey.label')} ${toggleLabel}`}
            disabled={disabled}
            onClick={() => setKeysOpen((open) => !open)}
            className={TOGGLE_CLASS}
          >
            {toggleLabel}
          </button>
        </div>
        {keysOpen ? (
          <div id={keysRegionId} data-part="store-config-keys" className={FIELD_CLASS}>
            <p className={HINT_CLASS}>{t('app.storeConfig.storeKey.hint')}</p>
            <textarea
              data-part="store-config-store-key"
              value={value.storeKey}
              rows={4}
              spellCheck={false}
              disabled={disabled}
              aria-labelledby={keysId}
              aria-invalid={keyInvalid}
              onChange={(event) => onChange({ ...value, storeKey: event.target.value })}
              className={keyInvalid ? `${TEXTAREA_CLASS} ${INVALID_CLASS}` : TEXTAREA_CLASS}
            />
            {errors?.storeKey !== undefined ? (
              <p role="alert" data-part="store-config-error-store-key" className={ERROR_CLASS}>
                {errors.storeKey}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
