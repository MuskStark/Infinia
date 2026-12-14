// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: single-host rewrite of ConnectionSettings/ApiHostFields.tsx for our one-base-URL providers — the Anthropic second host, CherryIN, Vertex/Azure branches and the request-configuration drawer were dropped; the endpoint-action hook's debounce became blur/Enter commit with a last-persisted guard, validation kept Cherry's http(s) rule but reports an inline error instead of toast+revert, reset-to-preset reads presets.ts instead of the registry endpointConfigs, and copy runs through the Platform seam (icons drawn locally, tokens per PORT-PLAN §5).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { Provider } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalPlatform } from '../../../platform/PlatformProvider.js'
import { providerPresetOf } from '../presets.js'

export interface ApiHostFieldProps {
  provider: Provider
  /** Api seam; `null` disables committing/resetting. */
  api: Api | null
  /** Called after a successful PATCH so the page can refresh its selection. */
  onSaved(provider: Provider): void
  /** R78: opens the custom-headers drawer (the 添加地址 label-row link). */
  onOpenRequestConfig(): void
}

/**
 * The http(s) guard, ported from Cherry `renderer/utils/api.ts`
 * `validateApiHost` (the subset useProviderEndpointActions relies on): a
 * non-empty host must parse as an http(s) URL; empty stays allowed (the
 * commit path handles it as a revert, R52).
 */
export function isHttpBaseUrl(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed === '') return true
  try {
    const url = new URL(trimmed)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const FIELD_CLASS =
  'h-8 min-w-0 flex-1 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'font-mono text-[length:var(--fs-13)] tabular-nums text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const LABEL_CLASS = 'block text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

/** R78 (card U3): the label row — API 地址 + the 添加地址 link. */
const LABEL_ROW_CLASS = 'mb-2 flex w-full items-center gap-2'

const LINK_CLASS =
  'cursor-pointer border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] underline ' +
  'decoration-[color:var(--border-strong)] underline-offset-2 transition-colors hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ICON_BUTTON_CLASS =
  'inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 ' +
  'bg-transparent p-0 text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] ' +
  'focus-visible:outline-none [&_svg]:h-[14px] [&_svg]:w-[14px]'

const COPIED_CLASS = 'text-[color:var(--success)]'

/** Stroke copy glyph (no lucide in web; drawn like settings/providers/icons.tsx). */
function CopyIcon() {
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
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

/** Stroke check for the transient copied feedback. */
function CheckIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

/** Stroke rotate-ccw for the reset-to-preset affordance. */
function ResetIcon() {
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
      <path d="M3 12a9 9 0 1 0 2.6-6.3" />
      <path d="M3 4v5h5" />
    </svg>
  )
}

/**
 * The single API host field (specs/web R52, card C3; label row R78, card
 * U3): the label row carries 添加地址 (opens the custom-headers drawer,
 * upstream's request-configuration slot); the field commits on blur/Enter
 * with exactly `{baseUrl}` only when the trimmed draft changed, inline
 * invalid-URL error without a PATCH, reset-to-preset when the catalogue
 * default differs and copy with transient feedback (the docs-link icon is
 * dropped by R78).
 */
export function ApiHostField({ provider, api, onSaved, onOpenRequestConfig }: ApiHostFieldProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const platform = useOptionalPlatform()
  const preset =
    provider.presetId !== null && provider.presetId !== undefined
      ? providerPresetOf(provider.presetId)
      : undefined
  const [draft, setDraft] = useState(provider.baseUrl ?? '')
  // Cherry's last-persisted ref: keeps "what the server holds" fresh even
  // before the parent's provider prop catches up (and in direct mounts).
  const [persisted, setPersisted] = useState(provider.baseUrl ?? '')
  const [invalid, setInvalid] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const copiedTimer = useRef<number | null>(null)

  // The parent cache is the truth: adopt its value whenever it changes.
  useEffect(() => {
    setPersisted(provider.baseUrl ?? '')
  }, [provider.baseUrl])

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
    },
    [],
  )

  const revert = (): void => {
    setDraft(persisted)
    setInvalid(false)
  }

  const commit = (): void => {
    if (api === null || saving) return
    const next = draft.trim()
    if (next === '') {
      revert()
      return
    }
    if (!isHttpBaseUrl(next)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    if (next === persisted.trim()) {
      setDraft(next)
      return
    }
    setSaving(true)
    api.providers
      .updateProvider(provider.id, { baseUrl: next })
      .then((saved) => {
        setPersisted(next)
        setDraft(next)
        onSaved(saved)
      })
      .catch(() => {
        revert()
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setSaving(false)
      })
  }

  const reset = (): void => {
    if (api === null || saving || preset === undefined) return
    const next = preset.defaultBaseUrl
    setDraft(next)
    setInvalid(false)
    setSaving(true)
    api.providers
      .updateProvider(provider.id, { baseUrl: next })
      .then((saved) => {
        setPersisted(next)
        onSaved(saved)
      })
      .catch(() => {
        revert()
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setSaving(false)
      })
  }

  const copy = (): void => {
    const value = draft.trim()
    if (value === '') return
    platform
      .copyText(value)
      .then(() => {
        setCopied(true)
        if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current)
        copiedTimer.current = window.setTimeout(() => {
          setCopied(false)
        }, 2000)
      })
      .catch(() => {
        toast.error(t('app.providers.host.copyFailed'))
      })
  }

  const resettable = preset !== undefined && preset.defaultBaseUrl !== persisted
  const copyable = draft.trim() !== ''

  return (
    <div data-part="provider-api-host">
      <div className={LABEL_ROW_CLASS}>
        <label className={LABEL_CLASS} htmlFor="provider-base-url-field">
          {t('app.providers.host.label')}
        </label>
        {/* R78: upstream wires this slot to its request-configuration
            drawer; ours opens the custom-headers drawer (R60). */}
        <button type="button" data-part="provider-host-add" className={LINK_CLASS} onClick={onOpenRequestConfig}>
          {t('app.providers.host.addAddress')}
        </button>
      </div>
      {/* R78: the row is the copy button's hover group — like upstream, the
          copy affordance stays invisible until the row is hovered. */}
      <div className="group/host flex items-center gap-1">
        <input
          id="provider-base-url-field"
          aria-label={t('app.providers.host.label')}
          className={FIELD_CLASS}
          value={draft}
          placeholder={t('app.setup.provider.baseUrlPlaceholder')}
          autoComplete="off"
          disabled={api === null || saving}
          onChange={(event) => {
            setDraft(event.target.value)
            if (invalid) setInvalid(false)
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit()
          }}
        />
        {copyable ? (
          <button
            type="button"
            data-part="provider-host-copy"
            aria-label={t('app.providers.host.copy')}
            title={t('app.providers.host.copy')}
            onClick={copy}
            className={`${ICON_BUTTON_CLASS} opacity-0 transition-opacity group-hover/host:opacity-100 focus-visible:opacity-100 ${copied ? COPIED_CLASS : ''}`}
          >
            {copied ? (
              <span data-part="provider-host-copied" className="inline-flex">
                <CheckIcon />
              </span>
            ) : (
              <CopyIcon />
            )}
          </button>
        ) : null}
        {resettable ? (
          <button
            type="button"
            data-part="provider-host-reset"
            aria-label={t('app.providers.host.reset')}
            title={t('app.providers.host.reset')}
            disabled={api === null || saving}
            onClick={reset}
            className={ICON_BUTTON_CLASS}
          >
            <ResetIcon />
          </button>
        ) : null}
      </div>
      {invalid ? (
        <p data-part="provider-host-error" className="mt-1 text-[length:var(--fs-12)] text-[color:var(--danger)]">
          {t('app.providers.host.invalid')}
        </p>
      ) : null}
    </div>
  )
}
