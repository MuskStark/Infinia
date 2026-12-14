// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: single-key rewrite of ConnectionSettings/ApiKey.tsx for the write-only Infinia key contract — the stored key is never rendered (no masked summary/copy/delete actions, no key-list drawer), the draft input keeps the one-row shape, and the label row carries the preset 获取密钥 help link. Card U3 (specs/web R77, Cherry 2.2.6): the R59 status chip is gone, the eye toggle is always rendered (disabled while the draft is empty), an edit-pencil button focuses the field, and the row's trailing edge hosts the caller's 检测 entry (the R15 probe) with its result region rendered full-width below the row; the primary 保存/更换 submit stays the draft path (R34/R59 semantics unchanged).
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { PRIMARY_BUTTON_CLASS } from '../../controls.js'
import { providerPresetOf } from '../presets.js'
import { EyeIcon, EyeOffIcon } from '../icons.js'

export interface ApiKeyFieldProps {
  provider: Provider
  /** Api seam; `null` disables the button. */
  api: Api | null
  /** Called with the PATCH response so the page can refresh its cache. */
  onSaved(provider: Provider): void
  /** The row's trailing 检测 entry (R77): the ConnectionTest button. */
  testSlot?: ReactNode
  /** The probe's full-width result region, rendered below the row (R77). */
  testResult?: ReactNode
}

const FIELD_CLASS =
  'h-8 min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** R77 (card U3): the value row — field, eye, pencil, then the 检测 slot. */
const ROW_CLASS = 'flex w-full min-w-0 items-center gap-1'

const LABEL_CLASS = 'block text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

/** The label row: API 密钥 + the preset's 获取密钥 link right of it. */
const LABEL_ROW_CLASS = 'mb-2 flex w-full items-center gap-2'

const LINK_CLASS =
  'cursor-pointer border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] underline ' +
  'decoration-[color:var(--border-strong)] underline-offset-2 transition-colors hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ICON_BUTTON_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'text-[color:var(--text-3)] transition-colors hover:text-[color:var(--text)] disabled:cursor-not-allowed ' +
  'disabled:opacity-40 focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-3 [&_svg]:w-3'

/** R34: the primary button never wraps — nowrap plus a minimum width. */
const REPLACE_CLASS = `${PRIMARY_BUTTON_CLASS} h-8 min-w-[72px] shrink-0 whitespace-nowrap`

/** Stroke pencil for the edit affordance (web draws its icons locally). */
function PencilIcon() {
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
    >
      <path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  )
}

/**
 * The key row (specs/web R17/R34/R59/R77, card U3): the label row renders
 * 「API 密钥」 with the preset's 获取密钥 link; the row below is the R34
 * draft input (masked; placeholder 已保存（输入可更换）), the always-present
 * eye toggle (disabled until a draft exists), the edit-pencil focus affordance
 * and the caller's 检测 slot at the trailing edge. The 保存/更换 button
 * appears only while a draft exists — its label flips with the stored state,
 * Enter in the field submits the same exactly-`{apiKey}` PATCH. Success
 * toasts 密钥已更新 and clears the draft; failure renders the inline
 * 密钥更换失败 error and keeps the draft (R59). The stored key value is
 * never rendered anywhere.
 */
export function ApiKeyField({ provider, api, onSaved, testSlot, testResult }: ApiKeyFieldProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const preset =
    provider.presetId !== null && provider.presetId !== undefined
      ? providerPresetOf(provider.presetId)
      : undefined
  const configured = provider.hasApiKey !== false
  const [draft, setDraft] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  const replace = (): void => {
    if (api === null || saving || draft === '') return
    setSaving(true)
    api.providers
      .updateProvider(provider.id, { apiKey: draft })
      .then((saved) => {
        setDraft('')
        setRevealed(false)
        setFailed(false)
        onSaved(saved)
        // R34: success confirms with the 密钥已更新 toast, not inline text.
        toast.success(t('app.providers.key.updated'))
      })
      .catch(() => {
        // R59: the failure renders inline and the draft survives for a retry.
        setFailed(true)
      })
      .finally(() => {
        setSaving(false)
      })
  }

  // R34: Enter in the field equals clicking the primary button.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') replace()
  }

  const getApiKeyUrl = preset?.website?.apiKey

  return (
    <div data-part="provider-key-field">
      <div className={LABEL_ROW_CLASS}>
        <label className={LABEL_CLASS} htmlFor="provider-api-key-field">
          {t('app.setup.provider.apiKey')}
        </label>
        {getApiKeyUrl !== undefined ? (
          <a
            data-part="provider-key-link"
            href={getApiKeyUrl}
            target="_blank"
            rel="noreferrer"
            className={LINK_CLASS}
          >
            {t('app.providers.key.getLink')}
          </a>
        ) : null}
      </div>
      <div className={ROW_CLASS}>
        <input
          id="provider-api-key-field"
          ref={inputRef}
          type={revealed ? 'text' : 'password'}
          className={FIELD_CLASS}
          value={draft}
          placeholder={provider.hasApiKey ? t('app.providers.form.keySaved') : t('app.setup.provider.apiKeyPlaceholder')}
          onChange={(event) => {
            setDraft(event.target.value)
            setFailed(false)
          }}
          onKeyDown={onKeyDown}
        />
        {/* R77: the eye is always rendered — disabled while there is no
            draft to reveal (the stored key itself is never rendered). */}
        <button
          type="button"
          data-part="provider-key-reveal"
          aria-label={revealed ? t('app.providers.key.hide') : t('app.providers.key.show')}
          disabled={draft === ''}
          onClick={() => {
            setRevealed((current) => !current)
          }}
          className={ICON_BUTTON_CLASS}
        >
          {revealed ? <EyeOffIcon /> : <EyeIcon />}
        </button>
        {/* R77: the pencil focuses the field (upstream opens its key-setup
            dialog; ours starts the replacement draft in place). */}
        <button
          type="button"
          data-part="provider-key-edit"
          aria-label={t('app.providers.key.edit')}
          disabled={api === null}
          onClick={() => {
            inputRef.current?.focus()
          }}
          className={ICON_BUTTON_CLASS}
        >
          <PencilIcon />
        </button>
        {testSlot}
        {draft !== '' ? (
          <button
            type="button"
            data-part="provider-key-replace"
            disabled={api === null || saving}
            onClick={replace}
            className={REPLACE_CLASS}
          >
            {configured ? t('app.providers.key.replace') : t('app.providers.key.save')}
          </button>
        ) : null}
      </div>
      {failed ? (
        <p data-part="provider-key-error" className="mt-1 text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {t('app.providers.key.replaceFailed')}
        </p>
      ) : null}
      {testResult}
    </div>
  )
}
