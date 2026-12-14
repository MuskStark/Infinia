/*
 * F6.2 step 3 — default sandbox level. Reuses the F2.12 SandboxPicker (its
 * full-access escalation confirm rides the existing app.chat.picker.sandbox.*
 * keys), framed as a wizard step. 「开始使用」 persists the draft via
 * PATCH /settings (payload built in SetupPage) and navigates home.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import type { SandboxLevel } from '@infinia/v2-protocol'

import { SandboxPicker } from '../chat/header/index.js'

export interface SandboxStepProps {
  sandbox: SandboxLevel
  onSandboxChange(sandbox: SandboxLevel): void
  saving: boolean
  errorMessage: string | null
  onBack(): void
  onFinish(): void
}

export function SandboxStep({
  sandbox,
  onSandboxChange,
  saving,
  errorMessage,
  onBack,
  onFinish,
}: SandboxStepProps): ReactNode {
  const { t } = useTranslation()
  return (
    <section data-part="setup-step-sandbox" className="flex flex-col gap-4">
      <div>
        <h2 className="text-[length:var(--fs-15)] font-semibold">{t('app.setup.sandbox.title')}</h2>
        <p className="mt-1 text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.setup.sandbox.hint')}</p>
      </div>

      <div className="flex items-center gap-3 rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg)] px-3 py-3">
        <SandboxPicker value={sandbox} onChange={(level) => onSandboxChange(level)} />
        <span className="text-[length:var(--fs-12)] text-[color:var(--text-3)]" data-part="setup-sandbox-value">
          {t(`app.chat.sandbox.${sandbox}` as const)}
        </span>
      </div>

      {errorMessage !== null ? (
        <p className="text-[length:var(--fs-13)] text-[color:var(--danger)]" data-part="setup-finish-failed">
          {t('app.setup.finish.failed', { message: errorMessage })}
        </p>
      ) : null}

      <div className="flex items-center justify-between">
        <button
          type="button"
          data-part="setup-back"
          disabled={saving}
          onClick={onBack}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border)] px-4 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-muted)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t('app.setup.back')}
        </button>
        <button
          type="button"
          data-part="setup-finish"
          disabled={saving}
          onClick={onFinish}
          className="h-8 cursor-pointer rounded-[var(--r-sm)] bg-[color:var(--bg-inverse)] px-4 text-[length:var(--fs-13)] font-medium text-[color:var(--bg)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? t('app.setup.finish.saving') : t('app.setup.finish')}
        </button>
      </div>
    </section>
  )
}
