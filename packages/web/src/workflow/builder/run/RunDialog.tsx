/*
 * Builder test-run dialog (card E4; the original's dialog): a Dialog wrapping
 * the shared RunFormFields field list — plus the permission-mode select (the
 * three sandbox levels, default Workspace write), the manual-run hint, the
 * collapsible advanced JSON input whose entries override the field values,
 * and the live required-fields alert that disables Start run. Submission
 * reuses the run form's validation (`fieldResult`) and starts the run the
 * same way (`POST /workflows/:id/runs`); a 202 hands the run id to
 * `onStarted` — the shell closes the dialog and watches the run.
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { JsonValue, SandboxLevel, WorkflowGraphFieldDef, WorkflowGraphNode } from '@infinia/v2-protocol'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../chat/session/api.js'
import { fieldResult, initialFieldState, type FieldState } from '../../form/fields.js'
import { RunFormFields } from '../../form/RunFormFields.js'
import { problemText } from '../../form/WorkflowInputFields.js'
import type { RunDialogProps } from '../contracts.js'

const LEVELS: readonly SandboxLevel[] = ['read-only', 'workspace-write', 'full-access']
const DEFAULT_LEVEL: SandboxLevel = 'workspace-write'

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

const ROW_CLASS = 'grid grid-cols-[150px_1fr] items-start gap-3 border-b border-[color:var(--border)] py-3'

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

const SELECT_CLASS =
  'h-[34px] w-full cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] ' +
  'px-2.5 text-[length:var(--fs-14)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const JSON_CLASS =
  'min-h-[76px] w-full resize-y rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'py-1.5 font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text)] ' +
  'placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const TOGGLE_CLASS =
  'inline-flex h-7 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function PlayIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--accent)]">
      <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="m6.6 5.6 4 2.4-4 2.4z" fill="currentColor" />
    </svg>
  )
}

/** The run form's emptiness notion (fields.ts keeps it private): text only. */
function isMissing(field: WorkflowGraphFieldDef, state: FieldState): boolean {
  if (field.type === 'boolean') return false
  return state.raw.trim() === ''
}

export default function RunDialog({ ctx, workflow, doc, onStarted, onClose }: RunDialogProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = ctx.api ?? contextApi
  const startNode = workflow.graph.nodes.find(
    (node): node is Extract<WorkflowGraphNode, { type: 'start' }> => node.type === 'start',
  )
  const fields: WorkflowGraphFieldDef[] = startNode === undefined ? [] : startNode.inputs
  const [states, setStates] = useState<Record<string, FieldState>>(() => {
    const initial: Record<string, FieldState> = {}
    for (const field of fields) initial[field.id] = initialFieldState(field)
    return initial
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sandbox, setSandbox] = useState<SandboxLevel>(DEFAULT_LEVEL)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [advancedRaw, setAdvancedRaw] = useState('')
  const [advancedInvalid, setAdvancedInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [startFailed, setStartFailed] = useState(false)

  const missing = fields.filter(
    (field) => field.required === true && isMissing(field, states[field.id] ?? initialFieldState(field)),
  )
  const missingNames = missing.map((field) => field.label).join(t('app.workflow.builder.run.nameSeparator'))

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
    if (api === null || submitting || missing.length > 0) return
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
    const raw = advancedRaw.trim()
    if (raw !== '') {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw) as unknown
      } catch {
        parsed = undefined
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setAdvancedInvalid(true)
        return
      }
      Object.assign(input, parsed as Record<string, JsonValue>)
    }
    setAdvancedInvalid(false)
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
      <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="run-dialog">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5">
              <PlayIcon />
              {t('app.workflow.builder.run.title')}
            </DialogTitle>
            <DialogDescription>
              {t('app.workflow.builder.run.subtitle', { name: workflow.name, nodes: doc.graph.nodes.length })}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-1 flex flex-col">
            <RunFormFields workflow={workflow} states={states} errors={errors} update={update} partPrefix="run-dialog" />
            <div data-part="run-dialog-row" data-field="permission" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.builder.run.permission')}</span>
              </div>
              <div>
                <select
                  aria-label={t('app.workflow.builder.run.permission')}
                  data-part="run-dialog-permission"
                  data-field="sandbox"
                  value={sandbox}
                  onChange={(event) => {
                    setSandbox(event.target.value as SandboxLevel)
                    setStartFailed(false)
                  }}
                  className={SELECT_CLASS}
                >
                  {LEVELS.map((level) => (
                    <option key={level} value={level} data-sandbox-level={level}>
                      {t(`app.chat.sandbox.${level}` as const)}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                  {t('app.workflow.builder.run.manualHint')}
                </p>
              </div>
            </div>
            <div data-part="run-dialog-row" data-field="advanced" className="py-3">
              <button
                type="button"
                data-part="run-dialog-advanced"
                aria-expanded={advancedOpen}
                onClick={() => {
                  setAdvancedOpen((open) => !open)
                }}
                className={TOGGLE_CLASS}
              >
                <span aria-hidden="true">{advancedOpen ? '▾' : '▸'}</span>
                {t('app.workflow.builder.run.advancedJson')}
              </button>
              {advancedOpen ? (
                <textarea
                  data-part="run-dialog-json"
                  aria-label={t('app.workflow.builder.run.advancedJson')}
                  value={advancedRaw}
                  placeholder={t('app.workflow.builder.run.advancedJsonPlaceholder')}
                  onChange={(event) => {
                    setAdvancedRaw(event.target.value)
                    setAdvancedInvalid(false)
                    setStartFailed(false)
                  }}
                  className={`${JSON_CLASS} mt-1.5`}
                />
              ) : null}
              {advancedInvalid ? (
                <p role="alert" data-part="run-dialog-json-error" className={ERROR_CLASS}>
                  {t('app.workflow.builder.run.jsonInvalid')}
                </p>
              ) : null}
            </div>
          </div>
          {missing.length > 0 ? (
            <p role="alert" data-part="run-dialog-required-alert" className={ERROR_CLASS}>
              {t('app.workflow.builder.run.requiredAlert', { names: missingNames })}
            </p>
          ) : null}
          {startFailed ? (
            <p role="alert" data-part="run-dialog-start-failed" className={ERROR_CLASS}>
              {t('app.workflow.form.startFailed')}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('app.workflow.builder.run.cancelDialog')}
            </Button>
            <Button
              type="submit"
              data-part="run-dialog-start"
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              disabled={submitting || missing.length > 0}
            >
              {submitting ? t('app.workflow.form.starting') : t('app.workflow.form.start')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
