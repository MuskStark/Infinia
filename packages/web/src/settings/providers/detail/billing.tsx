// The provider detail page's 计费 card (specs/web R169 ③, card · 子代理模型
// 与成本): one R128 card with the billing-mode row (a three-way segmented
// control — 免费 / 订阅 / API 按量) and a currency row (USD / CNY) that
// renders ONLY while the effective mode is `api`; an unset currency displays
// as the UI language's default (中文 → CNY, any other language → USD;
// 〔2026-12-26 补 · 用户指令「根据语言自动更改默认货币」). The save discipline is
// the enable switch's (R76, detail/header):
// an optimistic write over the shared providers cache, a rollback + toast on
// failure, and exact PATCH bodies — switching TO api carries the currency in
// the same request ({billingMode:"api", currency}, so the S-15 R52 currency
// constraint always holds), switching away PATCHes {billingMode} only and
// the stored currency survives, a currency change PATCHes
// {billingMode:"api", currency}. In api mode the card adds one explanatory
// line (R169 ③). No greyed controls ever: what does not apply is not
// rendered, and clicks while a PATCH is in flight are ignored in the handler
// instead of disabling the control.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { BillingMode, Currency, Provider } from '@infinia/v2-protocol'
import { Tooltip, useToast } from '@infinia/v2-ui'

export interface ProviderBillingCardProps {
  provider: Provider
  /** Api seam; the handlers no-op without one. */
  api: Api | null
  /** Called with the optimistic guess, the server answer or the rollback. */
  onSaved(provider: Provider): void
}

// R128 ③/④ (DefaultModelPage): 14px radius card, 14px semibold title,
// 32px rows with dividers.
const CARD_CLASS = 'rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] px-4 py-3.5'
const TITLE_CLASS = 'text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]'
const ROW_CLASS = 'flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3'
const ROW_TITLE_CLASS = 'flex min-w-0 items-center gap-2 text-[length:var(--fs-14)] text-[color:var(--text)]'
const DIVIDER_CLASS = 'h-px bg-[color:var(--border)]'
const NOTE_CLASS = 'pb-1 text-[length:var(--fs-12)] leading-4 text-[color:var(--text-3)]'

// The segmented options share the model drawer's kind-chip metrics.
const SEGMENT_ON_CLASS =
  'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent-soft)] px-2.5 text-[length:var(--fs-12)] font-medium text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
const SEGMENT_OFF_CLASS =
  'h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** Small circled question mark — the row help tooltip trigger (drawn locally). */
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
      className="h-3.5 w-3.5 shrink-0 cursor-help text-[color:var(--text-3)]"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  )
}

/** The R169 ③ billing-mode options, in spec order. */
const BILLING_MODES: readonly BillingMode[] = ['free', 'subscription', 'api']

/** The R169 ③ currency options, in spec order. */
const CURRENCIES: readonly Currency[] = ['USD', 'CNY']

/**
 * The currency a provider gets before the user picks one: Chinese UIs
 * default to CNY, every other language to USD. Pure — the language tag is
 * passed in (i18n reads it live, so switching the UI language moves the
 * resting value of the next provider the user switches to api billing).
 */
export function defaultCurrencyFor(language: string | undefined): Currency {
  return language !== undefined && language.trim().toLowerCase().startsWith('zh') ? 'CNY' : 'USD'
}

/**
 * The 计费 card under the connection block (R169 ③): mode segments · the
 * api-only currency segments · the api-only spend note. Every change is one
 * exact PATCH with the header-switch discipline (optimistic, rollback+toast).
 */
export function ProviderBillingCard({ provider, api, onSaved }: ProviderBillingCardProps): ReactNode {
  const { t, i18n } = useTranslation()
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const fallbackCurrency = defaultCurrencyFor(i18n.language)

  const mode: BillingMode = provider.billingMode ?? 'free'
  // The control's display value while no currency is stored follows the UI
  // language (R169 ③〔2026-12-26 修订〕).
  const currency: Currency = provider.currency ?? fallbackCurrency

  const patchBilling = (body: { billingMode: BillingMode; currency?: Currency }, guess: Provider): void => {
    if (api === null || saving) return
    setSaving(true)
    onSaved(guess)
    api.providers
      .updateProvider(provider.id, body)
      .then(onSaved)
      .catch(() => {
        onSaved(provider)
        toast.error(t('app.providers.form.saveFailed'))
      })
      .finally(() => {
        setSaving(false)
      })
  }

  // To api the mode and the currency ride ONE patch (E292); away, the body
  // carries the mode only and the stored currency survives (E292).
  const pickMode = (next: BillingMode): void => {
    if (next === mode) return
    if (next === 'api') {
      const withCurrency: Currency = provider.currency ?? fallbackCurrency
      patchBilling({ billingMode: 'api', currency: withCurrency }, { ...provider, billingMode: 'api', currency: withCurrency })
      return
    }
    patchBilling({ billingMode: next }, { ...provider, billingMode: next })
  }

  // Only reachable in api mode (the row renders then); the mode is repeated
  // so the body stays the exact {billingMode:'api', currency} shape.
  const pickCurrency = (next: Currency): void => {
    if (next === currency) return
    patchBilling({ billingMode: 'api', currency: next }, { ...provider, currency: next })
  }

  return (
    <div data-part="provider-billing" className={CARD_CLASS}>
      <h2 data-part="billing-title" className={TITLE_CLASS}>
        {t('app.providers.billing.title')}
      </h2>
      <div className="mt-1">
        <div data-part="billing-row" data-row="mode" className={ROW_CLASS}>
          <div className={ROW_TITLE_CLASS}>
            <span>{t('app.providers.billing.mode')}</span>
            <Tooltip content={t('app.providers.billing.modeHint')}>
              <span tabIndex={0} role="img" aria-label={t('app.providers.billing.modeHint')} data-part="billing-help" className="inline-flex cursor-help items-center">
                <HelpIcon />
              </span>
            </Tooltip>
          </div>
          <div role="group" aria-label={t('app.providers.billing.mode')} data-part="billing-mode" className="flex flex-wrap gap-1.5">
            {BILLING_MODES.map((candidate) => {
              const on = candidate === mode
              return (
                <button
                  key={candidate}
                  type="button"
                  aria-pressed={on}
                  data-value={candidate}
                  onClick={() => {
                    pickMode(candidate)
                  }}
                  className={on ? SEGMENT_ON_CLASS : SEGMENT_OFF_CLASS}
                >
                  {t(`app.providers.billing.mode.${candidate}` as const)}
                </button>
              )
            })}
          </div>
        </div>
        {/* R169 ③: the currency row exists only in api mode; the note line
            explains where each model's spend comes from. */}
        {mode === 'api' ? (
          <>
            <div className={DIVIDER_CLASS} />
            <div data-part="billing-row" data-row="currency" className={ROW_CLASS}>
              <div className={ROW_TITLE_CLASS}>
                <span>{t('app.providers.billing.currency')}</span>
              </div>
              <div role="group" aria-label={t('app.providers.billing.currency')} data-part="billing-currency" className="flex flex-wrap gap-1.5">
                {CURRENCIES.map((candidate) => {
                  const on = candidate === currency
                  return (
                    <button
                      key={candidate}
                      type="button"
                      aria-pressed={on}
                      data-value={candidate}
                      onClick={() => {
                        pickCurrency(candidate)
                      }}
                      className={on ? SEGMENT_ON_CLASS : SEGMENT_OFF_CLASS}
                    >
                      {candidate}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className={DIVIDER_CLASS} />
            <p data-part="billing-note" className={NOTE_CLASS}>
              {t('app.providers.billing.note')}
            </p>
          </>
        ) : null}
      </div>
    </div>
  )
}
