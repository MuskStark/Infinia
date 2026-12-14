/*
 * New-webhook dialog (card W5, ui-workflow R23): name, the optional run
 * input as a JSON textarea (the run form's R8 validation — a parse failure
 * blocks the submit with 「输入：不是合法的 JSON」), the sandbox picker and
 * the enable-on-create switch. The 201 answer is the only one carrying the
 * plaintext `secret` (specs/runs R17), so the dialog switches in place to
 * the one-time secret reveal; closing — through 我已保存 or the dialog's own
 * dismissal — unmounts the state and forgets the secret.
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { Api } from '@infinia/v2-client'
import type { CreateWebhookBody, JsonValue, SandboxLevel, WebhookTrigger } from '@infinia/v2-protocol'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Switch,
} from '@infinia/v2-ui'

import { SandboxPicker } from '../../chat/header/SandboxPicker.js'
import { useOptionalApi } from '../../chat/session/api.js'

import { WebhookSecretReveal } from './WebhookSecretReveal.js'

export interface WebhookCreateDialogProps {
  /** The webhook targets this workflow. */
  workflowId: string
  onClose(): void
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'py-1.5 text-[length:var(--fs-14)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const TEXTAREA_CLASS = `${CONTROL_CLASS} min-h-[72px] resize-y font-[family-name:var(--mono)] text-[length:var(--fs-13)]`

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

const ROW_CLASS = 'grid grid-cols-[150px_1fr] items-start gap-3 border-b border-[color:var(--border)] py-3'

const SWITCH_ROW_CLASS = 'grid grid-cols-[150px_1fr] items-center gap-3 border-b border-[color:var(--border)] py-3'

const SUBMIT_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] font-semibold text-[color:var(--text-on-accent)] hover:brightness-95 focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const CANCEL_CLASS =
  'inline-flex h-8 cursor-pointer items-center rounded-[var(--r-md)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function WebhookCreateDialog({ workflowId, onClose, api: apiProp }: WebhookCreateDialogProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const [name, setName] = useState('')
  const [inputRaw, setInputRaw] = useState('')
  const [sandbox, setSandbox] = useState<SandboxLevel>('read-only')
  const [enabled, setEnabled] = useState(true)
  const [errors, setErrors] = useState<{ name?: string; input?: string }>({})
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  // The create answer; its presence flips the dialog to the secret view.
  const [created, setCreated] = useState<WebhookTrigger | null>(null)
  const queryClient = useQueryClient()

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (api === null || saving) return
    const next: { name?: string; input?: string } = {}
    const trimmedName = name.trim()
    if (trimmedName === '') next.name = t('app.workflow.webhook.create.nameRequired')
    // R8 reuse: the JSON input parses client-side before anything is sent.
    let input: JsonValue | undefined
    if (inputRaw.trim() !== '') {
      try {
        input = JSON.parse(inputRaw) as JsonValue
      } catch {
        next.input = t('app.workflow.form.fieldError', {
          label: t('app.workflow.webhook.create.input'),
          reason: t('app.workflow.form.reason.json'),
        })
      }
    }
    setErrors(next)
    setFailed(false)
    if (next.name !== undefined || next.input !== undefined) return
    const body: CreateWebhookBody = {
      name: trimmedName,
      workflowId,
      sandbox,
      enabled,
      ...(input !== undefined ? { input } : {}),
    }
    setSaving(true)
    api.webhooks.create(body).then(
      (webhook) => {
        setSaving(false)
        // The 201 answer carries the plaintext secret; hold it only here.
        setCreated(webhook)
        // The card behind the dialog lists the new row without a reload.
        void queryClient.invalidateQueries({ queryKey: ['webhooks'] })
      },
      () => {
        setSaving(false)
        setFailed(true)
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="webhook-create">
        {created !== null ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('app.workflow.webhook.create.title')}</DialogTitle>
              <DialogDescription>{t('app.workflow.webhook.create.subtitle')}</DialogDescription>
            </DialogHeader>
            <div className="mt-2">
              <WebhookSecretReveal
                name={created.name}
                publicUrl={created.publicUrl}
                secret={created.secret ?? ''}
                onSaved={onClose}
              />
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('app.workflow.webhook.create.title')}</DialogTitle>
              <DialogDescription>{t('app.workflow.webhook.create.subtitle')}</DialogDescription>
            </DialogHeader>
            <form noValidate onSubmit={submit}>
              <div className="mt-1 flex flex-col">
                <div data-part="webhook-create-row" data-field="name" className={ROW_CLASS}>
                  <div className="pt-1.5">
                    <span className={LABEL_CLASS}>{t('app.workflow.webhook.create.name')}</span>
                  </div>
                  <div>
                    <input
                      aria-label={t('app.workflow.webhook.create.name')}
                      data-part="webhook-create-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder={t('app.workflow.webhook.create.namePlaceholder')}
                      className={`${CONTROL_CLASS} h-[34px]`}
                    />
                    {errors.name !== undefined ? <p role="alert" className={ERROR_CLASS}>{errors.name}</p> : null}
                  </div>
                </div>
                <div data-part="webhook-create-row" data-field="input" className={ROW_CLASS}>
                  <div className="pt-1.5">
                    <span className={LABEL_CLASS}>{t('app.workflow.webhook.create.input')}</span>
                  </div>
                  <div>
                    <textarea
                      aria-label={t('app.workflow.webhook.create.input')}
                      data-part="webhook-create-input"
                      value={inputRaw}
                      onChange={(event) => setInputRaw(event.target.value)}
                      placeholder='{"branch": "main"}'
                      className={TEXTAREA_CLASS}
                    />
                    {errors.input !== undefined ? <p role="alert" className={ERROR_CLASS}>{errors.input}</p> : null}
                  </div>
                </div>
                <div data-part="webhook-create-row" data-field="enabled" className={SWITCH_ROW_CLASS}>
                  <div>
                    <span className={LABEL_CLASS}>{t('app.workflow.webhook.create.enabled')}</span>
                  </div>
                  <div>
                    <Switch
                      checked={enabled}
                      onCheckedChange={(checked) => setEnabled(checked)}
                      aria-label={t('app.workflow.webhook.create.enabled')}
                      data-part="webhook-create-enabled"
                      className="cursor-pointer"
                    />
                  </div>
                </div>
                <div data-part="webhook-create-row" data-field="sandbox" className={SWITCH_ROW_CLASS}>
                  <div>
                    <span className={LABEL_CLASS}>{t('app.workflow.form.sandbox')}</span>
                  </div>
                  <div>
                    <SandboxPicker value={sandbox} onChange={setSandbox} />
                  </div>
                </div>
              </div>
              {failed ? (
                <p role="alert" data-part="webhook-create-failed" className={ERROR_CLASS}>
                  {t('app.workflow.webhook.create.failed')}
                </p>
              ) : null}
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={onClose} className={CANCEL_CLASS}>
                  {t('app.workflow.webhook.create.cancel')}
                </button>
                <button type="submit" disabled={saving} className={SUBMIT_CLASS}>
                  {saving ? t('app.workflow.webhook.create.saving') : t('app.workflow.webhook.create.save')}
                </button>
              </div>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
