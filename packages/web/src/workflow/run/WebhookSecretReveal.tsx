/*
 * One-time secret reveal (card W5, ui-workflow R23, specs/runs R17): the
 * view shown after a webhook is created or its secret rotated — the
 * plaintext secret and the trigger URL in monospace with copy buttons, plus
 * a curl example whose signature slot keeps the `<签名>` placeholder (the
 * signature is computed per request from the secret, so there is nothing to
 * paste). 我已保存 closes; the plaintext lives only in this component's
 * props/state and is dropped on unmount.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@infinia/v2-ui'

import { useOptionalPlatform } from '../../platform/PlatformProvider.js'

export interface WebhookSecretRevealProps {
  /** The trigger's name (context line above the secret). */
  name: string
  /** The inbound URL (`<publicBaseUrl>/api/v1/hooks/:id`). */
  publicUrl: string
  /** The plaintext secret of this reveal; never re-fetched. */
  secret: string
  /** 我已保存 — the host closes and forgets the secret. */
  onSaved(): void
}

const FIELD_CLASS =
  'flex min-w-0 items-center gap-2 rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-2.5 py-1.5'

const CODE_CLASS = 'min-w-0 flex-1 truncate font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text)]'

const COPY_BUTTON_CLASS =
  'h-7 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

export function WebhookSecretReveal({ name, publicUrl, secret, onSaved }: WebhookSecretRevealProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const platform = useOptionalPlatform()
  // Transient 已复制 feedback; failures toast through the same channel.
  const [copiedKey, setCopiedKey] = useState<'url' | 'secret' | null>(null)

  const copy = (key: 'url' | 'secret', text: string): void => {
    platform.copyText(text).then(
      () => {
        setCopiedKey(key)
        window.setTimeout(() => {
          setCopiedKey(null)
        }, 2000)
      },
      () => {
        toast.error(t('app.workflow.webhook.copyFailed'))
      },
    )
  }

  // R23's curl example, with the signing triple of specs/runs R17〔2026-12-29
  // 补 · 安全审查〕: the slots stay placeholders (the HMAC covers the
  // timestamp, the event id and the body, computed per request).
  const curl =
    `curl -X POST '${publicUrl}' ` +
    `-H 'Content-Type: application/json' ` +
    `-H 'x-infinia-timestamp: ${t('app.workflow.webhook.secret.timestamp')}' ` +
    `-H 'x-infinia-event-id: ${t('app.workflow.webhook.secret.eventId')}' ` +
    `-H 'x-infinia-signature: ${t('app.workflow.webhook.secret.signature')}' ` +
    `-d '{…}'`

  return (
    <div data-part="webhook-secret-reveal">
      <p data-part="webhook-secret-title" className="text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
        {t('app.workflow.webhook.secret.title')}
      </p>
      <p className="mt-1 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
        {name} · {t('app.workflow.webhook.secret.hint')}
      </p>

      <p className={`mt-3 ${LABEL_CLASS}`}>{t('app.workflow.webhook.secret.url')}</p>
      <div className={`mt-1 ${FIELD_CLASS}`} data-part="webhook-secret-url">
        <code className={CODE_CLASS} title={publicUrl}>
          {publicUrl}
        </code>
        <button type="button" data-part="webhook-copy-url" onClick={() => copy('url', publicUrl)} className={COPY_BUTTON_CLASS}>
          {copiedKey === 'url' ? t('app.workflow.webhook.copied') : t('app.workflow.webhook.copy')}
        </button>
      </div>

      <p className={`mt-3 ${LABEL_CLASS}`}>{t('app.workflow.webhook.secret.secretLabel')}</p>
      <div className={`mt-1 ${FIELD_CLASS}`} data-part="webhook-secret-value">
        <code className={CODE_CLASS} title={secret}>
          {secret}
        </code>
        <button type="button" data-part="webhook-copy-secret" onClick={() => copy('secret', secret)} className={COPY_BUTTON_CLASS}>
          {copiedKey === 'secret' ? t('app.workflow.webhook.copied') : t('app.workflow.webhook.copySecret')}
        </button>
      </div>

      <p className={`mt-3 ${LABEL_CLASS}`}>{t('app.workflow.webhook.secret.curlLabel')}</p>
      <pre
        data-testid="webhook-curl"
        className="mt-1 overflow-x-auto rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-2.5 py-2 font-[family-name:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
      >
        {curl}
      </pre>

      <div className="mt-4 flex justify-end">
        <button
          type="button"
          data-part="webhook-secret-saved"
          onClick={onSaved}
          className="inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        >
          {t('app.workflow.webhook.secret.saved')}
        </button>
      </div>
    </div>
  )
}
