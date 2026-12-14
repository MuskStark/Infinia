/*
 * The trigger-kind section of the schedule dialog (card W5, ui-workflow
 * R24): extracted from the create dialog so the same fields serve the edit
 * mode — one state object (`ScheduleTriggerState`) drives the kind radio
 * group and the per-kind inputs, `buildTrigger` validates and constructs the
 * protocol trigger (the same rules the submit used to inline: interval as
 * whole minutes, the client-side five-segment cron shape check, the
 * `HH:mm` / weekday passthroughs, `once` as an ISO instant), and
 * `triggerStateFromSchedule` seeds the state from an existing schedule.
 * Cron problems render here too: the client shape problem plus the server's
 * authoritative `details.problems[]` list (R11, same styles).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScheduleTrigger } from '@infinia/v2-protocol'

import { cronShapeProblem } from './cronShape.js'

export type RuleKind = 'interval' | 'cron' | 'daily' | 'weekly' | 'once'

/** Literal weekday numbers so the `weekday.${day}` i18n keys stay checkable. */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const

/** One entry of the server's 400/422 `details.problems[]` list (R11). */
export interface ServerProblem {
  field: number | undefined
  message: string
}

/** The five text inputs the trigger kinds edit, kept in one object. */
export interface ScheduleTriggerState {
  kind: RuleKind
  /** interval minutes as text (intervalSeconds = minutes × 60). */
  minutes: string
  cronExpr: string
  /** daily/weekly `HH:mm`. */
  time: string
  /** weekly weekday as text (0–6). */
  weekday: string
  /** once time as a `datetime-local` value. */
  at: string
}

export const DEFAULT_TRIGGER_STATE: ScheduleTriggerState = {
  kind: 'interval',
  minutes: '60',
  cronExpr: '',
  time: '09:00',
  weekday: '1',
  at: '',
}

/**
 * Validates the state and builds the protocol trigger. `errorKey` is the
 * i18n key of the blocking problem (`'cron-shape'` is the marker the dialog
 * translates through the cron problems list, R11); `trigger` is null then.
 */
export function buildTrigger(state: ScheduleTriggerState): {
  trigger: ScheduleTrigger | null
  errorKey: string | null
} {
  switch (state.kind) {
    case 'interval': {
      const parsed = Number(state.minutes)
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { trigger: null, errorKey: 'app.workflow.schedule.create.minutesInvalid' }
      }
      return { trigger: { kind: 'interval', intervalSeconds: parsed * 60 }, errorKey: null }
    }
    case 'cron':
      if (cronShapeProblem(state.cronExpr) !== null) return { trigger: null, errorKey: 'cron-shape' }
      return { trigger: { kind: 'cron', cronExpr: state.cronExpr.trim() }, errorKey: null }
    case 'daily':
      return { trigger: { kind: 'daily', time: state.time }, errorKey: null }
    case 'weekly':
      return { trigger: { kind: 'weekly', time: state.time, weekday: Number(state.weekday) }, errorKey: null }
    case 'once': {
      const atDate = state.at === '' ? null : new Date(state.at)
      if (atDate === null || Number.isNaN(atDate.getTime())) {
        return { trigger: null, errorKey: 'app.workflow.schedule.create.atInvalid' }
      }
      return { trigger: { kind: 'once', at: atDate.toISOString() }, errorKey: null }
    }
  }
}

/** Local `datetime-local` value of an ISO instant (the once input's shape). */
function toLocalInputValue(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Seeds the editing state from an existing schedule's trigger (edit mode). */
export function triggerStateFromSchedule(trigger: ScheduleTrigger): ScheduleTriggerState {
  const base = DEFAULT_TRIGGER_STATE
  switch (trigger.kind) {
    case 'interval':
      // Non-minute intervals round to the nearest whole minute (the field is
      // whole-minutes by definition; a change resubmits the trigger).
      return { ...base, kind: 'interval', minutes: String(Math.max(1, Math.round(trigger.intervalSeconds / 60))) }
    case 'cron':
      return { ...base, kind: 'cron', cronExpr: trigger.cronExpr }
    case 'daily':
      return { ...base, kind: 'daily', time: trigger.time }
    case 'weekly':
      return { ...base, kind: 'weekly', time: trigger.time, weekday: String(trigger.weekday) }
    case 'once':
      return { ...base, kind: 'once', at: toLocalInputValue(trigger.at) }
  }
}

const LABEL_CLASS = 'text-[length:var(--fs-13)] font-medium text-[color:var(--text-2)]'

const CONTROL_CLASS =
  'w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 ' +
  'py-1.5 text-[length:var(--fs-14)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const ERROR_CLASS = 'mt-1 text-[length:var(--fs-13)] text-[color:var(--danger)]'

const SEGMENT_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] border bg-[color:var(--bg)] px-2.5 py-1 text-[length:var(--fs-13)] transition-colors ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface ScheduleTriggerFieldsProps {
  value: ScheduleTriggerState
  onChange(next: ScheduleTriggerState): void
  /** The server's authoritative cron problems (R11), already parsed. */
  serverProblems: ServerProblem[]
  /** A client-side trigger error text rendered under the fields. */
  error?: string | undefined
}

const RULE_KINDS: readonly RuleKind[] = ['interval', 'cron', 'daily', 'weekly', 'once']

export function ScheduleTriggerFields({ value, onChange, serverProblems, error }: ScheduleTriggerFieldsProps): ReactNode {
  const { t } = useTranslation()
  const cronProblemsVisible =
    value.kind === 'cron' && (serverProblems.length > 0 || cronShapeProblem(value.cronExpr) !== null)
  return (
    <div>
      <div role="radiogroup" aria-label={t('app.workflow.schedule.create.rule')} className="flex flex-wrap gap-1">
        {RULE_KINDS.map((rule) => (
          <button
            key={rule}
            type="button"
            role="radio"
            aria-checked={value.kind === rule}
            data-part="schedule-create-kind"
            data-kind={rule}
            onClick={() => onChange({ ...value, kind: rule })}
            className={`${SEGMENT_CLASS} ${value.kind === rule ? 'border-[color:var(--border-strong)] bg-[color:var(--bg-muted)] font-medium text-[color:var(--text)]' : 'border-[color:var(--border)] text-[color:var(--text-2)]'}`}
          >
            {t(`app.workflow.schedule.create.rule.${rule}`)}
          </button>
        ))}
      </div>
      <div className="mt-2">
        {value.kind === 'interval' ? (
          <input
            aria-label={t('app.workflow.schedule.create.intervalMinutes')}
            data-part="schedule-create-minutes"
            type="number"
            min={1}
            value={value.minutes}
            onChange={(event) => onChange({ ...value, minutes: event.target.value })}
            className={`${CONTROL_CLASS} h-[34px]`}
          />
        ) : null}
        {value.kind === 'cron' ? (
          <div>
            <input
              aria-label={t('app.workflow.schedule.create.cronExpr')}
              data-part="schedule-create-cron"
              value={value.cronExpr}
              onChange={(event) => onChange({ ...value, cronExpr: event.target.value })}
              placeholder="30 9 * * *"
              className={`${CONTROL_CLASS} h-[34px] font-[family-name:var(--mono)]`}
            />
            {cronProblemsVisible ? (
              <div role="alert" data-part="cron-problems" className="mt-2 flex flex-col gap-1">
                {serverProblems.map((problem, index) => (
                  <p key={`${problem.field ?? 'x'}-${index}`} className={ERROR_CLASS}>
                    {problem.field === undefined
                      ? t('app.workflow.schedule.create.problem', { message: problem.message })
                      : t('app.workflow.schedule.create.problemSegment', {
                          field: problem.field + 1,
                          message: problem.message,
                        })}
                  </p>
                ))}
                {serverProblems.length === 0 && cronShapeProblem(value.cronExpr) !== null ? (
                  <p className={ERROR_CLASS}>{t('app.workflow.schedule.create.cronShape')}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {value.kind === 'daily' || value.kind === 'weekly' ? (
          <input
            aria-label={t('app.workflow.schedule.create.time')}
            data-part="schedule-create-time"
            type="time"
            value={value.time}
            onChange={(event) => onChange({ ...value, time: event.target.value })}
            className={`${CONTROL_CLASS} h-[34px]`}
          />
        ) : null}
        {value.kind === 'weekly' ? (
          <select
            aria-label={t('app.workflow.schedule.create.weekday')}
            data-part="schedule-create-weekday"
            value={value.weekday}
            onChange={(event) => onChange({ ...value, weekday: event.target.value })}
            className={`${CONTROL_CLASS} mt-2 h-[34px] cursor-pointer`}
          >
            {WEEKDAYS.map((day) => (
              <option key={day} value={String(day)}>
                {t(`app.workflow.schedule.weekday.${day}`)}
              </option>
            ))}
          </select>
        ) : null}
        {value.kind === 'once' ? (
          <input
            aria-label={t('app.workflow.schedule.create.onceAt')}
            data-part="schedule-create-at"
            type="datetime-local"
            value={value.at}
            onChange={(event) => onChange({ ...value, at: event.target.value })}
            className={`${CONTROL_CLASS} h-[34px]`}
          />
        ) : null}
        {error !== undefined ? (
          <div role="alert" data-part="schedule-trigger-error">
            <p className={ERROR_CLASS}>{error}</p>
          </div>
        ) : null}
      </div>
    </div>
  )
}

