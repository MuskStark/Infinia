/*
 * Run form (card F3.3, design wf-form-light.png): a dialog generated from the
 * workflow start node's nine field types (S-18「运行表单字段渲染」) — the field
 * controls themselves live in WorkflowInputFields, shared with the schedule
 * create dialog since §9.4 fix 4. The sandbox pill reuses the F2.12
 * SandboxPicker including its full-access risk confirmation. R8: a blocked
 * submit keeps the dialog open and shows `<label>：原因` under each offending
 * field; a 202 hands the new run id to `onStarted` (the host closes the
 * dialog and opens the run panel).
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api } from '@infinia/v2-client'
import type { JsonValue, SandboxLevel, Workflow } from '@infinia/v2-protocol'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@infinia/v2-ui'

import { SandboxPicker } from '../../chat/header/SandboxPicker.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { fieldResult, initialFieldState, startInputs, type FieldState } from './fields.js'
import { RunFormFields } from './RunFormFields.js'
import { problemText } from './WorkflowInputFields.js'

export interface RunFormProps {
  workflow: Workflow
  /** Called with the accepted run's id (202); the host opens the run panel. */
  onStarted(runId: string): void
  /** Dialog dismissed (cancel button, Esc or overlay). */
  onClose(): void
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

export function RunForm({ workflow, onStarted, onClose, api: apiProp }: RunFormProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const fields = startInputs(workflow)
  const [states, setStates] = useState<Record<string, FieldState>>(() => {
    const initial: Record<string, FieldState> = {}
    for (const field of fields) initial[field.id] = initialFieldState(field)
    return initial
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sandbox, setSandbox] = useState<SandboxLevel>('read-only')
  const [submitting, setSubmitting] = useState(false)
  const [startFailed, setStartFailed] = useState(false)

  const update = (id: string, next: Partial<FieldState>): void => {
    setStates((current) => ({ ...current, [id]: { ...(current[id] ?? { raw: '', checked: false }), ...next } }))
    setErrors((current) => {
      if (current[id] === undefined) return current
      const rest = { ...current }
      delete rest[id]
      return rest
    })
    setStartFailed(false)
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (api === null || submitting) return
    const input: Record<string, JsonValue> = {}
    const problems: Record<string, string> = {}
    for (const field of fields) {
      const state = states[field.id] ?? initialFieldState(field)
      const result = fieldResult(field, state)
      if (!result.ok) {
        problems[field.id] = t('app.workflow.form.fieldError', {
          label: field.label,
          reason: problemText(result.problem, (key, params) => (params === undefined ? t(key) : t(key, params))),
        })
        continue
      }
      if (result.value !== undefined) input[field.id] = result.value
    }
    setErrors(problems)
    if (Object.keys(problems).length > 0) return
    setSubmitting(true)
    setStartFailed(false)
    api.workflows
      .startRun(workflow.id, { input, sandbox })
      .then((run) => onStarted(run.id))
      .catch(() => {
        setSubmitting(false)
        setStartFailed(true)
      })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="run-form">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('app.workflow.form.title', { name: workflow.name })}</DialogTitle>
            <DialogDescription>{t('app.workflow.form.subtitle')}</DialogDescription>
          </DialogHeader>
          <div className="mt-1 flex flex-col">
            <RunFormFields workflow={workflow} states={states} errors={errors} update={update} />
            <div data-part="run-form-row" data-field="sandbox" className="grid grid-cols-[150px_1fr] items-start gap-3 border-b border-[color:var(--border)] py-3">
              <div className="pt-1.5">
                <span className="text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]">
                  {t('app.workflow.form.sandbox')}
                </span>
              </div>
              <div>
                <SandboxPicker value={sandbox} onChange={(level) => { setSandbox(level); setStartFailed(false) }} />
              </div>
            </div>
          </div>
          {startFailed ? (
            <p role="alert" data-part="run-form-start-failed" className={ERROR_CLASS}>
              {t('app.workflow.form.startFailed')}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('app.workflow.form.cancel')}
            </Button>
            <Button type="submit" className="bg-primary text-primary-foreground hover:bg-primary/90" disabled={submitting}>
              {submitting ? t('app.workflow.form.starting') : t('app.workflow.form.start')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
