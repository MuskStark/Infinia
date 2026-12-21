import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { actionable, confLabel, format, modeLabel } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asRecordsPage, type RecordsPage, type SentMessage, type SendTask } from '../types.js'
import { ChevronDown, ChevronRight, Search } from '../ui/Icons.js'

const PAGE_SIZE = 25
const TASK_STATUSES = ['PENDING', 'SENDING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED', 'REJECTED', 'EXPIRED'] as const

export interface RecordsTabProps {
  dict: Dictionary
}

/** One status chip: the localized label for the seven known statuses, otherwise the raw
 * code (the old view's rule). SUCCESS is the per-message delivery status. */
export function statusLabel(dict: Dictionary, status: string): string {
  switch (status) {
    case 'PENDING':
      return dict['records.statusPending']
    case 'SENDING':
      return dict['records.statusSending']
    case 'COMPLETED':
      return dict['records.statusCompleted']
    case 'PARTIAL_FAILED':
      return dict['records.partial']
    case 'FAILED':
      return dict['records.statusFailed']
    case 'REJECTED':
      return dict['records.statusRejected']
    case 'EXPIRED':
      return dict['records.statusExpired']
    case 'SUCCESS':
      return dict['records.statusSuccess']
    default:
      return status
  }
}

function statusTone(status: string): string {
  if (status === 'COMPLETED' || status === 'SUCCESS') return ' is-ok'
  if (status === 'PARTIAL_FAILED') return ' is-warn'
  if (status === 'FAILED') return ' is-bad'
  if (status === 'SENDING') return ' is-run'
  return ''
}

/** The send records tab (R39): searchable, status-filtered, paginated task cards with
 * expandable per-message details (3 recipients + overflow), a message-results card, and
 * deliberately no retry control anywhere. */
export function RecordsTab({ dict }: RecordsTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const [queryInput, setQueryInput] = useState('')
  const [taskStatus, setTaskStatus] = useState('')
  const [page, setPage] = useState<RecordsPage>({ tasks: [], messages: [] })
  const [offset, setOffset] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [detail, setDetail] = useState<SentMessage[] | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (atOffset: number, search: string, status: string): Promise<void> => {
      const params: Parameters<BridgeClient['recordsQuery']>[0] = { offset: atOffset, limit: PAGE_SIZE }
      if (search !== '') params['query'] = search
      if (status !== '') params['taskStatus'] = status
      const answer = await bridge.recordsQuery(params)
      if (!answer.ok) {
        setError(actionable(dict, answer, dict['records.loadAction']))
        return
      }
      setError(null)
      setPage(asRecordsPage(answer.data))
    },
    [bridge, dict],
  )

  useEffect(() => {
    void load(0, '', '')
  }, [load])

  async function toggleTask(task: SendTask): Promise<void> {
    if (expanded === task.confirmationId) {
      setExpanded(null)
      setDetail(null)
      return
    }
    setExpanded(task.confirmationId)
    setDetail(null)
    setDetailLoading(true)
    const answer = await bridge.recordsQuery({ confirmationId: task.confirmationId, limit: 100 })
    setDetailLoading(false)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['records.detailAction']))
      return
    }
    setDetail(asRecordsPage(answer.data).messages)
  }

  function searchNow(): void {
    setExpanded(null)
    setDetail(null)
    setOffset(0)
    void load(0, queryInput, taskStatus)
  }

  function pageTo(next: number): void {
    setExpanded(null)
    setDetail(null)
    setOffset(Math.max(0, next))
    void load(Math.max(0, next), queryInput, taskStatus)
  }

  return (
    <div>
      <p className="ml-title">{dict['records.title']}</p>
      <p className="ml-subtitle">{format(dict['records.subtitle'], { tasks: page.tasks.length, messages: page.messages.length })}</p>

      <div className="ml-card">
        <p className="ml-card-title">{dict['records.tasks']}</p>
        <div className="ml-row">
          <input
            type="text"
            className="ml-input"
            aria-label={dict['records.search']}
            placeholder={dict['records.search']}
            value={queryInput}
            onChange={event => setQueryInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') searchNow()
            }}
          />
          <select className="ml-input" aria-label={dict['records.status']} value={taskStatus} onChange={event => setTaskStatus(event.target.value)}>
            <option value="">{dict['records.allStatus']}</option>
            {TASK_STATUSES.map(status => (
              <option key={status} value={status}>
                {statusLabel(dict, status)}
              </option>
            ))}
          </select>
          <button type="button" className="ml-btn ml-btn-sm" aria-label={dict['common.search']} onClick={searchNow}>
            <Search />
          </button>
        </div>

        {page.tasks.length === 0 ? <p className="ml-empty">{dict['records.emptyTasks']}</p> : null}
        {page.tasks.map(task => (
          <div key={task.confirmationId} className="ml-taskrow">
            <button type="button" className="ml-taskhead" aria-label={dict['records.toggleDetail']} onClick={() => void toggleTask(task)}>
              {expanded === task.confirmationId ? <ChevronDown /> : <ChevronRight />}
              <span className="ml-mono ml-grow">{task.confirmationId}</span>
              <span className="ml-chipstatus">{modeLabel(dict, task.mode)}</span>
              <span className={`ml-chipstatus${statusTone(task.status)}`}>{statusLabel(dict, task.status)}</span>
              <span className="ml-mut">{formatTime(task.updatedAt)}</span>
            </button>
            {expanded === task.confirmationId && (
              <div className="ml-detail">
                {detailLoading ? (
                  <p className="ml-empty">{dict['records.loadingDetail']}</p>
                ) : detail === null || detail.length === 0 ? (
                  <p className="ml-empty">{dict['records.noMessages']}</p>
                ) : (
                  detail.map(message => (
                    <div key={message.id} className="ml-message">
                      <p>
                        <span className="ml-grow">{message.subject === '' ? dict['compose.noSubject'] : message.subject}</span>
                        <span className={`ml-chipstatus${statusTone(message.status)}`}>{statusLabel(dict, message.status)}</span>
                      </p>
                      <p className="ml-sub">
                        {message.accountEmail}
                        {message.sentAt === '' ? '' : ` · ${formatTime(message.sentAt)}`}
                      </p>
                      <RecipientsLine message={message} dict={dict} />
                      {message.errorMessage !== '' && (
                        <p className="ml-sub">
                          {dict['records.error']}: {message.errorMessage}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ))}

        <div className="ml-pager">
          <button type="button" className="ml-btn ml-btn-sm" disabled={offset === 0} onClick={() => pageTo(offset - PAGE_SIZE)}>
            {dict['common.previous']}
          </button>
          <span className="ml-pageinfo">{format(dict['common.page'], { page: Math.floor(offset / PAGE_SIZE) + 1 })}</span>
          <button type="button" className="ml-btn ml-btn-sm" disabled={page.tasks.length < PAGE_SIZE} onClick={() => pageTo(offset + PAGE_SIZE)}>
            {dict['common.next']}
          </button>
        </div>
      </div>

      <div className="ml-card">
        <p className="ml-card-title">{dict['records.messages']}</p>
        {page.messages.length === 0 ? (
          <p className="ml-empty">{dict['records.emptyMessages']}</p>
        ) : (
          <table className="ml-table">
            <thead>
              <tr>
                <th>{dict['compose.subject']}</th>
                <th>{dict['records.account']}</th>
                <th>{dict['records.status']}</th>
                <th>{dict['records.error']}</th>
                <th>{dict['records.sentAt']}</th>
              </tr>
            </thead>
            <tbody>
              {page.messages.map(message => (
                <tr key={message.id}>
                  <td>{message.subject === '' ? dict['compose.noSubject'] : message.subject}</td>
                  <td>{message.accountEmail}</td>
                  <td>
                    <span className={`ml-chipstatus${statusTone(message.status)}`}>{statusLabel(dict, message.status)}</span>
                  </td>
                  <td>{message.errorMessage}</td>
                  <td>{formatTime(message.sentAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {error !== null && (
        <p className="ml-alert" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** 每封最多显示 3 个收件人 + `+N`（R39）。 */
function RecipientsLine({ message, dict }: { message: SentMessage; dict: Dictionary }): ReactNode {
  if (message.recipients.length === 0) return <p className="ml-sub">{confLabel(dict, 'to')}: {dict['common.none']}</p>
  const shown = message.recipients.slice(0, 3).join(', ')
  const overflow = message.recipients.length - 3
  return (
    <p className="ml-sub">
      {dict['records.recipients']}: {shown}
      {overflow > 0 ? ` ${format(dict['contacts.tagsMore'], { count: overflow })}` : ''}
    </p>
  )
}

function formatTime(iso: string): string {
  if (iso === '') return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number): string => (value < 10 ? `0${value}` : String(value))
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
