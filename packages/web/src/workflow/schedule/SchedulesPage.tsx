/*
 * Schedules page (card F3.4, /schedules, design schedules-light.png, S-18
 * R12–R14): the schedule table (name, workflow, rule summary, next fire,
 * sandbox, enable toggle, fire-now, edit, delivery records, delete), the
 * three non-content states (loading / error + retry / empty guidance) and
 * the 15-second silent refresh (injectable for tests; react-query pauses the
 * interval while the document is hidden, S-18 R12). Deleting confirms
 * through the danger dialog; a disable toggle takes effect immediately
 * without a confirmation (R13). Card W5 adds the R24 edit action (the
 * prefilled dialog submitting the R19 partial update) and the R25 per-row
 * 投递记录 expansion (the latest 20 with a cursor-driven 加载更多).
 */
import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Schedule, ScheduleList } from '@infinia/v2-protocol'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDialog, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { ContentColumn } from '../../app/ContentColumn.js'
import { DeliveryList } from '../run/DeliveryList.js'
import { ScheduleCreateDialog } from './ScheduleCreateDialog.js'
import { nextFireText, triggerSummary } from './summary.js'

export const SCHEDULES_QUERY_KEY = ['schedules'] as const
/** R12: the scheduler ticks every 15 s; the page mirrors that rhythm. */
export const REFRESH_MS = 15000

export interface SchedulesPageProps {
  /** Api override for tests; defaults to the provider seam. */
  api?: Api | null | undefined
  /** Refresh interval override (tests inject a fake-timer-friendly value). */
  refreshMs?: number | undefined
}

const HEADING_CLASS = 'text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]'

const HINT_CLASS = 'text-[length:var(--fs-13)] text-[color:var(--text-3)]'

const BUTTON_CLASS =
  'inline-flex h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const PRIMARY_BUTTON_CLASS =
  'inline-flex h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] bg-primary px-2.5 ' +
  'text-[length:var(--fs-13)] font-medium text-primary-foreground transition-colors hover:bg-primary/90 ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const DANGER_BUTTON_CLASS = `${BUTTON_CLASS} text-[color:var(--danger)] hover:bg-[color:var(--danger-soft)]`

const TH_CLASS = 'text-left font-medium text-[color:var(--text-3)]'

const TD_CLASS = 'text-[color:var(--text)]'

const SWITCH_CLASS =
  'relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-[var(--r-pill)] border-0 transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function useSchedulesQuery(api: Api | null, refreshMs: number = REFRESH_MS) {
  return useQuery<ScheduleList, ApiError>({
    queryKey: SCHEDULES_QUERY_KEY,
    enabled: api !== null,
    refetchInterval: refreshMs,
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('this query needs an Api provider; it is disabled without one')
      return api.schedules.listSchedules({}, { signal })
    },
  })
}

export function SchedulesPage({ api: apiProp, refreshMs }: SchedulesPageProps): ReactNode {
  const { t, i18n } = useTranslation()
  const contextApi = useOptionalApi()
  const api = apiProp ?? contextApi
  const queryClient = useQueryClient()
  const toast = useToast()
  const dialog = useDialog()
  const interval = refreshMs ?? REFRESH_MS
  const schedulesQuery = useSchedulesQuery(api, interval)
  const workflowsQuery = useQuery({
    enabled: api !== null,
    queryKey: ['workflows-for-schedules'],
    queryFn: () => {
      if (api === null) throw new Error('this query needs an Api provider; it is disabled without one')
      return api.workflows.listWorkflows({}, {})
    },
  })
  const [creating, setCreating] = useState(false)
  /** R24: the schedule under edit (same dialog, prefilled, PATCH diff). */
  const [editing, setEditing] = useState<Schedule | null>(null)
  /** R25: the row with an expanded delivery ledger. */
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const navigate = useNavigate()

  const schedules = schedulesQuery.data?.items ?? []
  const workflowNames = new Map<string, string>(
    (workflowsQuery.data?.items ?? []).map((workflow) => [workflow.id, workflow.name]),
  )
  const now = new Date()
  const adapter = (key: string, params?: Record<string, string>): string =>
    params === undefined ? t(key) : t(key, params)

  const setScheduleInCache = (updated: Schedule): void => {
    queryClient.setQueryData<ScheduleList>(SCHEDULES_QUERY_KEY, (current) =>
      current === undefined
        ? current
        : { ...current, items: current.items.map((item) => (item.id === updated.id ? updated : item)) },
    )
  }

  const toggle = (schedule: Schedule): void => {
    if (api === null || schedulesQuery.isFetching) return
    const previous = schedulesQuery.data
    const next = { ...schedule, enabled: !schedule.enabled }
    setScheduleInCache(next)
    api.schedules.updateSchedule(schedule.id, { enabled: next.enabled }).then(
      (updated) => setScheduleInCache(updated),
      () => {
        if (previous !== undefined) queryClient.setQueryData(SCHEDULES_QUERY_KEY, previous)
        toast.error(t('app.workflow.schedule.toggleFailed'))
      },
    )
  }

  const fire = (schedule: Schedule): void => {
    if (api === null) return
    api.schedules.fireSchedule(schedule.id).then(
      () => toast.success(t('app.workflow.schedule.fired', { name: schedule.name })),
      () => toast.error(t('app.workflow.schedule.fireFailed')),
    )
  }

  const remove = (schedule: Schedule): void => {
    if (api === null) return
    void dialog
      .confirm({
        title: t('app.workflow.schedule.deleteTitle'),
        message: t('app.workflow.schedule.deleteMessage', { name: schedule.name }),
        confirmLabel: t('app.workflow.schedule.deleteConfirm'),
        cancelLabel: t('app.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return
        api.schedules.deleteSchedule(schedule.id).then(
          () => {
            queryClient.setQueryData<ScheduleList>(SCHEDULES_QUERY_KEY, (current) =>
              current === undefined
                ? current
                : { ...current, items: current.items.filter((item) => item.id !== schedule.id) },
            )
            void queryClient.invalidateQueries({ queryKey: SCHEDULES_QUERY_KEY })
            toast.success(t('app.workflow.schedule.deleted', { name: schedule.name }))
          },
          () => toast.error(t('app.workflow.schedule.deleteFailed')),
        )
      })
  }

  const created = (): void => {
    setCreating(false)
    void queryClient.invalidateQueries({ queryKey: SCHEDULES_QUERY_KEY })
    toast.success(t('app.workflow.schedule.create.created'))
  }

  /** R24: the edit dialog saved; the row updates in place. */
  const saved = (updated: Schedule): void => {
    setEditing(null)
    setScheduleInCache(updated)
    void queryClient.invalidateQueries({ queryKey: SCHEDULES_QUERY_KEY })
    toast.success(t('app.workflow.schedule.editSaved'))
  }

  /** R25: a delivery's run opens on the schedule's workflow run panel. */
  const openRun = (schedule: Schedule, runId: string): void => {
    void navigate({ to: '/workflows/$id', params: { id: schedule.workflowId }, search: { run: runId } })
  }

  const table = (
    <table data-part="schedule-table" className="w-full border-collapse text-[length:var(--fs-13)]">
      <thead>
        <tr className="border-b border-[color:var(--border)]">
          <th className={`${TH_CLASS} px-2.5 py-2`}>{t('app.workflow.schedule.col.name')}</th>
          <th className={`${TH_CLASS} px-2.5 py-2`}>{t('app.workflow.schedule.col.workflow')}</th>
          <th className={`${TH_CLASS} px-2.5 py-2`}>{t('app.workflow.schedule.col.rule')}</th>
          <th className={`${TH_CLASS} px-2.5 py-2`}>{t('app.workflow.schedule.col.nextFire')}</th>
          <th className={`${TH_CLASS} px-2.5 py-2`}>{t('app.workflow.schedule.col.sandbox')}</th>
          <th className={`${TH_CLASS} px-2.5 py-2`} aria-label={t('app.workflow.schedule.col.actions')} />
        </tr>
      </thead>
      <tbody>
        {schedules.map((schedule) => (
          <Fragment key={schedule.id}>
            <tr data-part="schedule-row" data-schedule-id={schedule.id} className="border-b border-[color:var(--border)]">
              <td className={`px-2.5 py-2.5 font-medium ${TD_CLASS}`}>{schedule.name}</td>
              <td className={`px-2.5 py-2.5 ${TD_CLASS}`}>{workflowNames.get(schedule.workflowId) ?? schedule.workflowId}</td>
              <td className={`px-2.5 py-2.5 ${TD_CLASS}`} data-part="schedule-rule">
                {triggerSummary(schedule.trigger, adapter, i18n.language, now)}
              </td>
              <td className={`px-2.5 py-2.5 tabular-nums ${TD_CLASS}`} data-part="schedule-next-fire">
                {nextFireText(schedule, adapter, i18n.language, now)}
              </td>
              <td className={`px-2.5 py-2.5 ${TD_CLASS}`}>
                {schedule.sandbox === undefined
                  ? t('app.workflow.schedule.defaultSandbox')
                  : t(`app.chat.sandbox.${schedule.sandbox}` as const)}
              </td>
              <td className="px-2.5 py-2.5">
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={schedule.enabled}
                    aria-label={t('app.workflow.schedule.toggle.aria', { name: schedule.name })}
                    data-part="schedule-toggle"
                    data-enabled={schedule.enabled ? 'true' : 'false'}
                    onClick={() => toggle(schedule)}
                    className={`${SWITCH_CLASS} ${schedule.enabled ? 'bg-[color:var(--success)]' : 'bg-[color:var(--border-strong)]'}`}
                  >
                    <span
                      className={`inline-block h-[16px] w-[16px] rounded-full bg-[color:var(--bg)] transition-transform ${schedule.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
                    />
                  </button>
                  <button type="button" data-part="schedule-fire" className={BUTTON_CLASS} onClick={() => fire(schedule)}>
                    {t('app.workflow.schedule.fire')}
                  </button>
                  {/* R24: the edit entry — the same dialog, prefilled, PATCH diff. */}
                  <button
                    type="button"
                    data-part="schedule-edit"
                    className={BUTTON_CLASS}
                    onClick={() => setEditing(schedule)}
                  >
                    {t('app.workflow.schedule.edit')}
                  </button>
                  {/* R25: the delivery ledger expansion. */}
                  <button
                    type="button"
                    data-part="schedule-deliveries"
                    className={BUTTON_CLASS}
                    onClick={() => setExpandedId((current) => (current === schedule.id ? null : schedule.id))}
                  >
                    {t('app.workflow.webhook.deliveries')}
                  </button>
                  <button type="button" data-part="schedule-delete" className={DANGER_BUTTON_CLASS} onClick={() => remove(schedule)}>
                    {t('app.workflow.schedule.delete')}
                  </button>
                </div>
              </td>
            </tr>
            {expandedId === schedule.id ? (
              <tr data-part="schedule-deliveries-row">
                <td colSpan={6} className="px-2.5 pb-3">
                  {api !== null ? (
                    <DeliveryList
                      ledgerKey={`schedule:${schedule.id}`}
                      fetchPage={(params) => api.schedules.deliveries(schedule.id, params)}
                      onOpenRun={(runId) => openRun(schedule, runId)}
                    />
                  ) : null}
                </td>
              </tr>
            ) : null}
          </Fragment>
        ))}
      </tbody>
    </table>
  )

  return (
    // R129 (E247): the page root is the shared content column — the route's
    // one page-scroll root.
    <ContentColumn data-part="page-scroll" data-page="schedules">
      <div className="flex items-center gap-3">
        <h1 data-part="schedules-title" className={HEADING_CLASS}>
          {t('page.schedules.title')}
        </h1>
        <span className={HINT_CLASS} data-part="schedules-refresh-hint">
          {t('app.workflow.schedule.refreshHint')}
        </span>
        <span className="flex-1" />
        <button type="button" data-part="schedules-new" className={PRIMARY_BUTTON_CLASS} onClick={() => setCreating(true)}>
          {t('app.workflow.schedule.new')}
        </button>
      </div>
      {schedulesQuery.isError && schedulesQuery.data !== undefined ? (
        <p role="alert" data-part="schedules-refresh-error" className="mt-3 text-[length:var(--fs-13)] text-[color:var(--danger)]">
          {t('app.workflow.schedule.loadFailed')}
        </p>
      ) : null}
      {schedulesQuery.isPending ? (
        <p data-part="schedules-loading" className={`mt-6 ${HINT_CLASS}`}>
          {t('app.workflow.schedule.loading')}
        </p>
      ) : null}
      {schedulesQuery.isError && schedulesQuery.data === undefined ? (
        <div data-part="schedules-error" className="mt-6">
          <p className="text-[length:var(--fs-14)] text-[color:var(--danger)]">{t('app.workflow.schedule.loadFailed')}</p>
          <button type="button" data-part="schedules-retry" className={`${BUTTON_CLASS} mt-2`} onClick={() => void schedulesQuery.refetch()}>
            {t('app.workflow.schedule.retry')}
          </button>
        </div>
      ) : null}
      {schedulesQuery.isSuccess && schedules.length === 0 ? (
        <div data-part="schedules-empty" className="mt-6">
          <p className="text-[length:var(--fs-14)] font-medium text-[color:var(--text)]">{t('app.workflow.schedule.empty')}</p>
          <p className={`mt-1 ${HINT_CLASS}`}>{t('app.workflow.schedule.emptyHint')}</p>
          <button type="button" data-part="schedules-new-empty" className={`${PRIMARY_BUTTON_CLASS} mt-3`} onClick={() => setCreating(true)}>
            {t('app.workflow.schedule.new')}
          </button>
        </div>
      ) : null}
      {schedulesQuery.isSuccess && schedules.length > 0 ? <div className="mt-4">{table}</div> : null}
      {creating ? (
        <ScheduleCreateDialog
          workflows={workflowsQuery.data?.items ?? []}
          onClose={() => setCreating(false)}
          onCreated={created}
          api={api}
        />
      ) : null}
      {editing !== null ? (
        <ScheduleCreateDialog
          workflows={workflowsQuery.data?.items ?? []}
          schedule={editing}
          onClose={() => setEditing(null)}
          onCreated={created}
          onSaved={saved}
          api={api}
        />
      ) : null}
    </ContentColumn>
  )
}
