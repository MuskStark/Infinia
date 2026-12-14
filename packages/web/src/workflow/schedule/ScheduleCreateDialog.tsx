/*
 * New / edit schedule dialog (card F3.4, design schedule-new-light.png, S-18
 * R10; the edit mode is card W5, ui-workflow R24): name, workflow dropdown,
 * one of the five trigger kinds (interval default — switching the kind shows
 * only that kind's fields, now the shared ScheduleTriggerFields section),
 * the workflow's run-input fields, sandbox pill and the enable switch. Cron
 * gets the basic five-segment shape check client-side; segment-level
 * problems from the server's 400/422 `details.problems[]` render in the same
 * list (R11, server is authoritative). A failed submit keeps the dialog open.
 *
 * Edit mode (pass `schedule`): the dialog opens prefilled from the resource
 * (fixed input values seed the typed field controls through
 * `fieldStateFromValue`), the save button stays disabled until something
 * actually differs (scheduleChanges, the R19 partial-update diff), and the
 * submit PATCHes only the changed fields. A `once` trigger sitting in the
 * past is refused client-side before any request (R24: 不允许保持过去的时间).
 *
 * §9.4 walkthrough fix 4: a schedule cannot ask for input at fire time, so
 * once a workflow with start-node inputs is selected the raw JSON textarea is
 * replaced by the run form's typed field controls (WorkflowInputFields, the
 * nine field types of F3.3) — required fields gate the submit (`<label>：
 * 必填`), filled values ride Schedule.input as the fixed values each
 * triggered run starts with. A workflow without start inputs keeps the JSON
 * textarea.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type {
  CreateScheduleBody,
  JsonValue,
  SandboxLevel,
  Schedule,
  ScheduleTrigger,
  UpdateScheduleBody,
  Workflow,
} from '@infinia/v2-protocol'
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
import { fieldResult, fieldStateFromValue, initialFieldState, startInputs, type FieldState } from '../form/fields.js'
import { problemText, WorkflowInputFields } from '../form/WorkflowInputFields.js'
import { DEFAULT_SCHEDULE_SANDBOX, jsonEquals, scheduleChanges } from './scheduleDiff.js'
import {
  buildTrigger,
  DEFAULT_TRIGGER_STATE,
  ScheduleTriggerFields,
  triggerStateFromSchedule,
  type ServerProblem,
} from './ScheduleTriggerFields.js'

export interface ScheduleCreateDialogProps {
  workflows: Workflow[]
  onClose(): void
  /** Called with the created schedule (201); the host refreshes and closes. */
  onCreated(schedule: Schedule): void
  /** Edit mode: the schedule under edit; the submit PATCHes its changes (R24). */
  schedule?: Schedule | undefined
  /** Edit mode only: called with the updated schedule (200). */
  onSaved?: ((schedule: Schedule) => void) | undefined
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
}

/** Parses the server's `details.problems[]` (R11); a non-list degrades to []. */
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

/** Initial editing state for one workflow's start-node fields. */
function statesFor(workflow: Workflow | undefined): Record<string, FieldState> {
  const initial: Record<string, FieldState> = {}
  if (workflow !== undefined) {
    for (const field of startInputs(workflow)) initial[field.id] = initialFieldState(field)
  }
  return initial
}

/** Seeds the typed field controls from a schedule's fixed input (edit mode). */
function seedStatesFromInput(schedule: Schedule, workflows: Workflow[]): Record<string, FieldState> {
  const workflow = workflows.find((entry) => entry.id === schedule.workflowId)
  const fields = workflow === undefined ? [] : startInputs(workflow)
  if (fields.length === 0) return {}
  const values =
    schedule.input !== null && typeof schedule.input === 'object' && !Array.isArray(schedule.input)
      ? (schedule.input as Record<string, unknown>)
      : {}
  const initial: Record<string, FieldState> = {}
  for (const field of fields) initial[field.id] = fieldStateFromValue(field, values[field.id])
  return initial
}

export function ScheduleCreateDialog({
  workflows,
  onClose,
  onCreated,
  schedule,
  onSaved,
  api: apiProp,
}: ScheduleCreateDialogProps): ReactNode {
  const { t } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const isEdit = schedule !== undefined
  const [name, setName] = useState(schedule?.name ?? '')
  const [workflowId, setWorkflowId] = useState(schedule?.workflowId ?? '')
  const [triggerState, setTriggerState] = useState(() =>
    schedule === undefined ? DEFAULT_TRIGGER_STATE : triggerStateFromSchedule(schedule.trigger),
  )
  const [inputRaw, setInputRaw] = useState(() =>
    schedule === undefined || schedule.input === undefined ? '' : JSON.stringify(schedule.input, null, 2),
  )
  const [fieldStates, setFieldStates] = useState<Record<string, FieldState>>(() =>
    schedule === undefined ? {} : seedStatesFromInput(schedule, workflows),
  )
  const [sandbox, setSandbox] = useState<SandboxLevel>(schedule?.sandbox ?? DEFAULT_SCHEDULE_SANDBOX)
  const [enabled, setEnabled] = useState(schedule?.enabled ?? true)
  const [problems, setProblems] = useState<ServerProblem[]>([])
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [submitFailed, setSubmitFailed] = useState(false)

  const selectedWorkflow = workflows.find((workflow) => workflow.id === workflowId)
  const fields = selectedWorkflow === undefined ? [] : startInputs(selectedWorkflow)
  const hasInputFields = fields.length > 0

  const setKindAndReset = (next: typeof triggerState): void => {
    setTriggerState(next)
    setProblems([])
    setFieldErrors((current) => {
      const rest = { ...current }
      delete rest.trigger
      return rest
    })
    setSubmitFailed(false)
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
    setSubmitFailed(false)
  }

  const updateField = (id: string, next: Partial<FieldState>): void => {
    setFieldStates((current) => ({ ...current, [id]: { ...(current[id] ?? { raw: '', checked: false }), ...next } }))
    setFieldErrors((current) => {
      if (current[id] === undefined) return current
      const rest = { ...current }
      delete rest[id]
      return rest
    })
    setSubmitFailed(false)
  }

  /**
   * Collects the schedule input from the typed fields or the raw JSON. The
   * per-field errors land under the field's own id (the typed controls read
   * `fieldErrors[field.id]`); the raw textarea's error rides `input`.
   */
  const collectInput = (
    translate: (key: string, params?: Record<string, string | number>) => string,
  ): { input: JsonValue | undefined; fieldErrors: Record<string, string> } => {
    if (hasInputFields) {
      const collected: Record<string, JsonValue> = {}
      const errs: Record<string, string> = {}
      for (const field of fields) {
        const state = fieldStates[field.id] ?? initialFieldState(field)
        const result = fieldResult(field, state)
        if (!result.ok) {
          errs[field.id] = translate('app.workflow.form.fieldError', {
            label: field.label,
            reason: problemText(result.problem, (key, params) =>
              params === undefined ? translate(key) : translate(key, params),
            ),
          })
          continue
        }
        if (result.value !== undefined) collected[field.id] = result.value
      }
      // All-empty optional fields submit no input at all.
      return { input: Object.keys(collected).length > 0 ? collected : undefined, fieldErrors: errs }
    }
    if (inputRaw.trim() === '') return { input: undefined, fieldErrors: {} }
    try {
      return { input: JSON.parse(inputRaw) as JsonValue, fieldErrors: {} }
    } catch {
      return {
        input: undefined,
        fieldErrors: { input: translate('app.workflow.schedule.create.inputInvalid') },
      }
    }
  }

  // R24: the save button stays disabled while the draft matches the schedule.
  const hasChanges = useMemo<boolean>(() => {
    if (schedule === undefined) return true
    if (name.trim() !== schedule.name) return true
    if (workflowId !== schedule.workflowId) return true
    if (sandbox !== (schedule.sandbox ?? DEFAULT_SCHEDULE_SANDBOX)) return true
    if (enabled !== schedule.enabled) return true
    if (triggerState.kind === 'once' && triggerState.at !== '') {
      const at = new Date(triggerState.at)
      if (!Number.isNaN(at.getTime()) && at.getTime() <= Date.now()) return true
    }
    const built = buildTrigger(triggerState)
    if (built.trigger === null || !jsonEquals(built.trigger, schedule.trigger)) return true
    const collected = collectInput((key) => t(key))
    if (Object.keys(collected.fieldErrors).length > 0) return true
    return !jsonEquals(collected.input ?? null, schedule.input ?? null)
  }, [schedule, name, workflowId, sandbox, enabled, triggerState, fieldStates, inputRaw, fields, hasInputFields, t])

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (api === null || saving) return
    const errors: Record<string, string> = {}
    const trimmedName = name.trim()
    if (trimmedName === '') errors.name = t('app.workflow.schedule.create.nameRequired')
    if (workflowId === '') errors.workflow = t('app.workflow.schedule.create.workflowRequired')
    const built = buildTrigger(triggerState)
    if (built.errorKey === 'cron-shape') errors.trigger = 'cron-shape'
    else if (built.errorKey !== null) errors.trigger = t(built.errorKey)
    // R24: a `once` trigger may not sit in the past — refused client-side
    // before any request is built.
    if (built.trigger?.kind === 'once' && new Date(built.trigger.at).getTime() <= Date.now()) {
      errors.trigger = t('app.workflow.schedule.oncePast')
    }
    const collected = collectInput((key, params) => (params === undefined ? t(key) : t(key, params)))
    Object.assign(errors, collected.fieldErrors)
    setFieldErrors(errors)
    setProblems([])
    setSubmitFailed(false)
    if (Object.keys(errors).length > 0 || built.trigger === null) return
    setSaving(true)
    if (isEdit && schedule !== undefined) {
      const diff = scheduleChanges(schedule, {
        name: trimmedName,
        workflowId,
        trigger: built.trigger,
        input: collected.input,
        sandbox,
        enabled,
      })
      if (!diff.changed) {
        setSaving(false)
        return
      }
      api.schedules.updateSchedule(schedule.id, diff.body).then(
        (updated) => onSaved?.(updated),
        (error: ApiError) => {
          setSaving(false)
          const serverProblems = problemsOf(error.details)
          if (serverProblems.length > 0) {
            setProblems(serverProblems)
            return
          }
          setSubmitFailed(true)
        },
      )
      return
    }
    const body: CreateScheduleBody = {
      name: trimmedName,
      trigger: built.trigger,
      workflowId,
      sandbox,
      enabled,
      ...(collected.input !== undefined ? { input: collected.input } : {}),
    }
    api.schedules.createSchedule(body).then(
      (created) => onCreated(created),
      (error: ApiError) => {
        setSaving(false)
        const serverProblems = problemsOf(error.details)
        if (serverProblems.length > 0) {
          setProblems(serverProblems)
          return
        }
        setSubmitFailed(true)
      },
    )
  }

  const title = isEdit ? t('app.workflow.schedule.editTitle') : t('app.workflow.schedule.create.title')
  const saveLabel = isEdit
    ? saving
      ? t('app.workflow.schedule.editSaving')
      : t('app.workflow.schedule.editSave')
    : saving
      ? t('app.workflow.schedule.create.saving')
      : t('app.workflow.schedule.create.save')

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[85vh] max-w-[660px] overflow-y-auto" data-part="schedule-create">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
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
                <ScheduleTriggerFields
                  value={triggerState}
                  onChange={setKindAndReset}
                  serverProblems={problems}
                  error={fieldErrors.trigger !== undefined && fieldErrors.trigger !== 'cron-shape' ? fieldErrors.trigger : undefined}
                />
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
          {submitFailed ? (
            <p role="alert" data-part="schedule-create-failed" className={ERROR_CLASS}>
              {isEdit ? t('app.workflow.schedule.editFailed') : t('app.workflow.schedule.create.failed')}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('app.workflow.schedule.create.cancel')}
            </Button>
            <Button
              type="submit"
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              disabled={saving || (isEdit && !hasChanges)}
            >
              {saveLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
