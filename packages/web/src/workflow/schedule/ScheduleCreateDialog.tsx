/*
 * New-schedule dialog (card F3.4, design schedule-new-light.png, S-18 R10):
 * name, workflow dropdown, one of the five trigger kinds (interval default —
 * switching the kind shows only that kind's fields), the workflow's run-input
 * fields, sandbox pill and the enable-on-create switch. Cron gets the basic
 * five-segment shape check client-side; segment-level problems from the
 * server's 400 `details.problems[]` render in the same list (R11, server is
 * authoritative). A failed create keeps the dialog open.
 *
 * §9.4 walkthrough fix 4: a schedule cannot ask for input at fire time, so
 * once a workflow with start-node inputs is selected the raw JSON textarea is
 * replaced by the run form's typed field controls (WorkflowInputFields, the
 * nine field types of F3.3) — required fields gate the submit (`<label>：
 * 必填`), filled values ride Schedule.input as the fixed values each
 * triggered run starts with. A workflow without start inputs keeps the JSON
 * textarea.
 */
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { CreateScheduleBody, JsonValue, SandboxLevel, Schedule, ScheduleTrigger, Workflow } from '@infinia/v2-protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
} from '@infinia/v2-ui'

import { SandboxPicker } from '../../chat/header/SandboxPicker.js'
import { useOptionalApi } from '../../chat/session/api.js'
import { fieldResult, initialFieldState, startInputs, type FieldState } from '../form/fields.js'
import { problemText, WorkflowInputFields } from '../form/WorkflowInputFields.js'
import { cronShapeProblem } from './cronShape.js'

export interface ScheduleCreateDialogProps {
  workflows: Workflow[]
  onClose(): void
  /** Called with the created schedule (201); the host refreshes and closes. */
  onCreated(schedule: Schedule): void
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

const RULE_KINDS = ['interval', 'cron', 'daily', 'weekly', 'once'] as const
type RuleKind = (typeof RULE_KINDS)[number]

/** Literal weekday numbers so the `weekday.${day}` i18n keys stay checkable. */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const

interface ServerProblem {
  field: number | undefined
  message: string
}

function problemsOf(details: unknown): ServerProblem[] {
  if (typeof details !== 'object' || details === null) return []
  const problems = (details as { problems?: unknown }).problems
  if (!Array.isArray(problems)) return []
  const parsed: ServerProblem[] = []
  for (const problem of problems) {
    if (typeof problem !== 'object' || problem === null) continue
    const message = (problem as { message?: unknown }).message
    if (typeof message !== 'string' || message === '') continue
    const field = (problem as { field?: unknown }).field
    parsed.push({ field: typeof field === 'number' ? field : undefined, message })
  }
  return parsed
}

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'py-1.5 text-[length:var(--fs-14)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const TEXTAREA_CLASS = `${CONTROL_CLASS} min-h-[64px] resize-y font-[family-name:var(--mono)] text-[length:var(--fs-13)]`

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

const ROW_CLASS = 'grid grid-cols-[150px_1fr] items-start gap-3 border-b border-[color:var(--border)] py-3'

const HINT_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const SEGMENT_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] border bg-[color:var(--bg)] px-2.5 py-1 text-[length:var(--fs-13)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** Initial editing state for one workflow's start-node fields. */
function statesFor(workflow: Workflow | undefined): Record<string, FieldState> {
  const initial: Record<string, FieldState> = {}
  if (workflow !== undefined) {
    for (const field of startInputs(workflow)) initial[field.id] = initialFieldState(field)
  }
  return initial
}

export function ScheduleCreateDialog({
  workflows,
  onClose,
  onCreated,
  api: apiProp,
}: ScheduleCreateDialogProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const [name, setName] = useState('')
  const [workflowId, setWorkflowId] = useState('')
  const [kind, setKind] = useState<RuleKind>('interval')
  const [minutes, setMinutes] = useState('60')
  const [cronExpr, setCronExpr] = useState('')
  const [time, setTime] = useState('09:00')
  const [weekday, setWeekday] = useState('1')
  const [at, setAt] = useState('')
  const [inputRaw, setInputRaw] = useState('')
  const [fieldStates, setFieldStates] = useState<Record<string, FieldState>>({})
  const [sandbox, setSandbox] = useState<SandboxLevel>('read-only')
  const [enabled, setEnabled] = useState(true)
  const [problems, setProblems] = useState<ServerProblem[]>([])
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [createFailed, setCreateFailed] = useState(false)

  const selectedWorkflow = workflows.find((workflow) => workflow.id === workflowId)
  const fields = selectedWorkflow === undefined ? [] : startInputs(selectedWorkflow)
  const hasInputFields = fields.length > 0

  const kindLabel = (rule: RuleKind): string => t(`app.workflow.schedule.create.rule.${rule}`)

  const setKindAndReset = (next: RuleKind): void => {
    setKind(next)
    setProblems([])
    setFieldErrors((current) => {
      const rest = { ...current }
      delete rest.trigger
      return rest
    })
    setCreateFailed(false)
  }

  /** Selects a workflow and re-seeds the typed input fields from its start node. */
  const changeWorkflow = (next: string): void => {
    setWorkflowId(next)
    setFieldStates(statesFor(workflows.find((workflow) => workflow.id === next)))
    setFieldErrors((current) => {
      const rest: Record<string, string> = {}
      for (const [key, value] of Object.entries(current)) {
        if (key === 'workflow' || key === 'name') rest[key] = value
      }
      return rest
    })
    setProblems([])
    setCreateFailed(false)
  }

  const updateField = (id: string, next: Partial<FieldState>): void => {
    setFieldStates((current) => ({ ...current, [id]: { ...(current[id] ?? { raw: '', checked: false }), ...next } }))
    setFieldErrors((current) => {
      if (current[id] === undefined) return current
      const rest = { ...current }
      delete rest[id]
      return rest
    })
    setCreateFailed(false)
  }

  const cronList = (expr: string, server: ServerProblem[]): ReactNode => {
    if (server.length === 0 && cronShapeProblem(expr) === null) return null
    return (
      <div role="alert" data-part="cron-problems" className="mt-2 flex flex-col gap-1">
        {server.map((problem, index) => (
          <p key={`${problem.field ?? 'x'}-${index}`} className={ERROR_CLASS}>
            {problem.field === undefined
              ? t('app.workflow.schedule.create.problem', { message: problem.message })
              : t('app.workflow.schedule.create.problemSegment', { field: problem.field + 1, message: problem.message })}
          </p>
        ))}
        {server.length === 0 && cronShapeProblem(expr) !== null ? (
          <p className={ERROR_CLASS}>{t('app.workflow.schedule.create.cronShape')}</p>
        ) : null}
      </div>
    )
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (api === null || saving) return
    const errors: Record<string, string> = {}
    const trimmedName = name.trim()
    if (trimmedName === '') errors.name = t('app.workflow.schedule.create.nameRequired')
    if (workflowId === '') errors.workflow = t('app.workflow.schedule.create.workflowRequired')
    let trigger: ScheduleTrigger | null = null
    if (kind === 'interval') {
      const parsed = Number(minutes)
      if (!Number.isInteger(parsed) || parsed < 1) errors.trigger = t('app.workflow.schedule.create.minutesInvalid')
      else trigger = { kind: 'interval', intervalSeconds: parsed * 60 }
    } else if (kind === 'cron') {
      if (cronShapeProblem(cronExpr) !== null) errors.trigger = 'cron-shape'
      else trigger = { kind: 'cron', cronExpr: cronExpr.trim() }
    } else if (kind === 'once') {
      const atDate = at === '' ? null : new Date(at)
      if (atDate === null || Number.isNaN(atDate.getTime())) errors.trigger = t('app.workflow.schedule.create.atInvalid')
      else trigger = { kind: 'once', at: atDate.toISOString() }
    } else {
      trigger = kind === 'daily' ? { kind: 'daily', time } : { kind: 'weekly', time, weekday: Number(weekday) }
    }
    // §9.4 fix 4: with typed fields the values collected from the controls
    // are the schedule's fixed input; without them the raw JSON stands.
    let input: JsonValue | undefined
    if (hasInputFields) {
      const collected: Record<string, JsonValue> = {}
      for (const field of fields) {
        const state = fieldStates[field.id] ?? initialFieldState(field)
        const result = fieldResult(field, state)
        if (!result.ok) {
          errors[field.id] = t('app.workflow.form.fieldError', {
            label: field.label,
            reason: problemText(result.problem, (key, params) => (params === undefined ? t(key) : t(key, params))),
          })
          continue
        }
        if (result.value !== undefined) collected[field.id] = result.value
      }
      // All-empty optional fields submit no input at all.
      if (Object.keys(collected).length > 0) input = collected
    } else if (inputRaw.trim() !== '') {
      try {
        input = JSON.parse(inputRaw) as JsonValue
      } catch {
        errors.input = t('app.workflow.schedule.create.inputInvalid')
      }
    }
    setFieldErrors(errors)
    setProblems([])
    setCreateFailed(false)
    if (trigger === null || Object.keys(errors).length > 0) return
    const body: CreateScheduleBody = {
      name: trimmedName,
      trigger,
      workflowId,
      sandbox,
      enabled,
      ...(input !== undefined ? { input } : {}),
    }
    setSaving(true)
    api.schedules.createSchedule(body).then(
      (schedule) => onCreated(schedule),
      (error: ApiError) => {
        setSaving(false)
        const serverProblems = problemsOf(error.details)
        if (serverProblems.length > 0) {
          setProblems(serverProblems)
          return
        }
        setCreateFailed(true)
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="schedule-create">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('app.workflow.schedule.create.title')}</DialogTitle>
            <DialogDescription>{t('app.workflow.schedule.create.subtitle')}</DialogDescription>
          </DialogHeader>
          <div className="mt-1 flex flex-col">
            <div data-part="schedule-create-row" data-field="name" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.schedule.create.name')}</span>
              </div>
              <div>
                <input
                  aria-label={t('app.workflow.schedule.create.name')}
                  data-part="schedule-create-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('app.workflow.schedule.create.namePlaceholder')}
                  className={`${CONTROL_CLASS} h-[34px]`}
                />
                {fieldErrors.name !== undefined ? <p role="alert" className={ERROR_CLASS}>{fieldErrors.name}</p> : null}
              </div>
            </div>
            <div data-part="schedule-create-row" data-field="workflow" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.schedule.create.workflow')}</span>
              </div>
              <div>
                <select
                  aria-label={t('app.workflow.schedule.create.workflow')}
                  data-part="schedule-create-workflow"
                  value={workflowId}
                  onChange={(event) => changeWorkflow(event.target.value)}
                  className={`${CONTROL_CLASS} h-[34px] cursor-pointer`}
                >
                  <option value="">{t('app.workflow.form.chooseOption')}</option>
                  {workflows.map((workflow) => (
                    <option key={workflow.id} value={workflow.id}>
                      {workflow.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.workflow !== undefined ? (
                  <p role="alert" className={ERROR_CLASS}>{fieldErrors.workflow}</p>
                ) : null}
              </div>
            </div>
            <div data-part="schedule-create-row" data-field="trigger" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.schedule.create.rule')}</span>
              </div>
              <div>
                <div role="radiogroup" aria-label={t('app.workflow.schedule.create.rule')} className="flex flex-wrap gap-1">
                  {RULE_KINDS.map((rule) => (
                    <button
                      key={rule}
                      type="button"
                      role="radio"
                      aria-checked={kind === rule}
                      data-part="schedule-create-kind"
                      data-kind={rule}
                      onClick={() => setKindAndReset(rule)}
                      className={`${SEGMENT_CLASS} ${kind === rule ? 'border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]' : 'border-[color:var(--border)] text-[color:var(--text-2)]'}`}
                    >
                      {kindLabel(rule)}
                    </button>
                  ))}
                </div>
                <div className="mt-2">
                  {kind === 'interval' ? (
                    <input
                      aria-label={t('app.workflow.schedule.create.intervalMinutes')}
                      data-part="schedule-create-minutes"
                      type="number"
                      min={1}
                      value={minutes}
                      onChange={(event) => setMinutes(event.target.value)}
                      className={`${CONTROL_CLASS} h-[34px]`}
                    />
                  ) : null}
                  {kind === 'cron' ? (
                    <div>
                      <input
                        aria-label={t('app.workflow.schedule.create.cronExpr')}
                        data-part="schedule-create-cron"
                        value={cronExpr}
                        onChange={(event) => {
                          setCronExpr(event.target.value)
                          setProblems([])
                        }}
                        placeholder="30 9 * * *"
                        className={`${CONTROL_CLASS} h-[34px] font-[family-name:var(--mono)]`}
                      />
                      {cronList(cronExpr, problems)}
                    </div>
                  ) : null}
                  {kind === 'daily' || kind === 'weekly' ? (
                    <input
                      aria-label={t('app.workflow.schedule.create.time')}
                      data-part="schedule-create-time"
                      type="time"
                      value={time}
                      onChange={(event) => setTime(event.target.value)}
                      className={`${CONTROL_CLASS} h-[34px]`}
                    />
                  ) : null}
                  {kind === 'weekly' ? (
                    <select
                      aria-label={t('app.workflow.schedule.create.weekday')}
                      data-part="schedule-create-weekday"
                      value={weekday}
                      onChange={(event) => setWeekday(event.target.value)}
                      className={`${CONTROL_CLASS} mt-2 h-[34px] cursor-pointer`}
                    >
                      {WEEKDAYS.map((day) => (
                        <option key={day} value={String(day)}>
                          {t(`app.workflow.schedule.weekday.${day}`)}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {kind === 'once' ? (
                    <input
                      aria-label={t('app.workflow.schedule.create.onceAt')}
                      data-part="schedule-create-at"
                      type="datetime-local"
                      value={at}
                      onChange={(event) => setAt(event.target.value)}
                      className={`${CONTROL_CLASS} h-[34px]`}
                    />
                  ) : null}
                  {fieldErrors.trigger !== undefined && fieldErrors.trigger !== 'cron-shape' ? (
                    <div role="alert" data-part="cron-problems">
                      <p className={ERROR_CLASS}>{fieldErrors.trigger}</p>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
            {hasInputFields ? (
              <div data-part="schedule-create-row" data-field="input" className={ROW_CLASS}>
                <div className="pt-1.5">
                  <p className={HINT_CLASS}>{t('app.workflow.schedule.create.inputFieldsHint')}</p>
                </div>
                <div className="min-w-0">
                  <WorkflowInputFields
                    fields={fields}
                    states={fieldStates}
                    errors={fieldErrors}
                    update={updateField}
                    partPrefix="schedule-create-field"
                  />
                </div>
              </div>
            ) : (
              <div data-part="schedule-create-row" data-field="input" className={ROW_CLASS}>
                <div className="pt-1.5">
                  <span className={LABEL_CLASS}>{t('app.workflow.schedule.create.input')}</span>
                </div>
                <div>
                  <textarea
                    aria-label={t('app.workflow.schedule.create.input')}
                    data-part="schedule-create-input"
                    value={inputRaw}
                    onChange={(event) => setInputRaw(event.target.value)}
                    className={TEXTAREA_CLASS}
                  />
                  {fieldErrors.input !== undefined ? <p role="alert" className={ERROR_CLASS}>{fieldErrors.input}</p> : null}
                </div>
              </div>
            )}
            <div data-part="schedule-create-row" data-field="enabled" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.schedule.create.enabled')}</span>
              </div>
              <div>
                <Switch
                  checked={enabled}
                  onCheckedChange={(checked) => setEnabled(checked)}
                  aria-label={t('app.workflow.schedule.create.enabled')}
                  data-part="schedule-create-enabled"
                  className="cursor-pointer"
                />
              </div>
            </div>
            <div data-part="schedule-create-row" data-field="sandbox" className={ROW_CLASS}>
              <div className="pt-1.5">
                <span className={LABEL_CLASS}>{t('app.workflow.form.sandbox')}</span>
              </div>
              <div>
                <SandboxPicker value={sandbox} onChange={setSandbox} />
              </div>
            </div>
          </div>
          {createFailed ? (
            <p role="alert" data-part="schedule-create-failed" className={ERROR_CLASS}>
              {t('app.workflow.schedule.create.failed')}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('app.workflow.schedule.create.cancel')}
            </Button>
            <Button type="submit" className="bg-primary text-primary-foreground hover:bg-primary/90" disabled={saving}>
              {saving ? t('app.workflow.schedule.create.saving') : t('app.workflow.schedule.create.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
