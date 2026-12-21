import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { useMailBridge } from '../bridge/react.js'
import { actionable, format } from '../i18n.js'
import type { Dictionary } from '../i18n/zh.js'
import { asArchiveMessage, parseProgressLine, type ArchiveJob, type ArchiveMessage } from '../types.js'
import { Close, Computer } from '../ui/Icons.js'
import { formatDateTime } from '../util.js'
import { Select } from '../ui/Select.js'

const PAGE_SIZE = 25
const POLL_MS = 1000

export interface ArchiveTabProps {
  accounts: { id: string; email: string; isDefault: boolean }[]
  dict: Dictionary
  closeLabel: string
}

function emptyJob(jobId: string): ArchiveJob {
  return { jobId, status: 'RUNNING', done: false, processed: 0, newArchived: 0, skippedDuplicates: 0, failures: 0, error: '' }
}

/** The archive tab (R38): IMAP folder → .eml collect as a background job with a 1 s poll,
 * a four-cell progress grid parsed from the job log, and a 25-per-page results table with
 * a detail view. */
export function ArchiveTab({ accounts, dict, closeLabel }: ArchiveTabProps): ReactNode {
  const bridge: BridgeClient = useMailBridge()
  const [accountId, setAccountId] = useState('')
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('INBOX')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [output, setOutput] = useState('')
  const [job, setJob] = useState<ArchiveJob | null>(null)
  const [summary, setSummary] = useState<{ text: string; bad: boolean } | null>(null)
  const [results, setResults] = useState<ArchiveMessage[]>([])
  const [offset, setOffset] = useState(0)
  const [detail, setDetail] = useState<ArchiveMessage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pollRef = useRef<number | null>(null)
  const cursorRef = useRef(0)

  // Accounts arrive once; preselect the default.
  useEffect(() => {
    if (accountId !== '' || accounts.length === 0) return
    const preferred = accounts.find(account => account.isDefault) ?? accounts[0]
    setAccountId(preferred === undefined ? '' : preferred.id)
  }, [accounts, accountId])

  const loadFolders = useCallback(
    async (id: string): Promise<void> => {
      if (id === '') return
      const answer = await bridge.imapFolders(id)
      if (!answer.ok) {
        setFolders(['INBOX'])
        setFolder('INBOX')
        return
      }
      const list = answer.data['folders']
      const names = Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []
      setFolders(names.length > 0 ? names : ['INBOX'])
      setFolder(names.length > 0 && names.includes('INBOX') ? 'INBOX' : (names[0] ?? 'INBOX'))
    },
    [bridge],
  )

  useEffect(() => {
    void loadFolders(accountId)
  }, [accountId, loadFolders])

  const loadResults = useCallback(
    async (atOffset: number): Promise<void> => {
      const answer = await bridge.archiveQuery({ accountId, folder, offset: atOffset, limit: PAGE_SIZE })
      if (!answer.ok) {
        setError(actionable(dict, answer, dict['archive.loadAction']))
        return
      }
      const list = Array.isArray(answer.data['messages']) ? answer.data['messages'] : []
      setResults(list.filter(v => typeof v === 'object' && v !== null).map(asArchiveMessage))
    },
    [accountId, folder, bridge, dict],
  )

  // No account chosen yet (the list is still loading): nothing to query —
  // the server would refuse an empty id (real-host finding).
  useEffect(() => {
    if (accountId !== '') void loadResults(0)
  }, [accountId, loadResults])

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current)
    }
  }, [])

  function advance(answerData: Record<string, unknown>): void {
    const logs = Array.isArray(answerData['logs']) ? answerData['logs'].filter((item): item is string => typeof item === 'string') : []
    cursorRef.current = typeof answerData['cursor'] === 'number' ? answerData['cursor'] : cursorRef.current
    const status = typeof answerData['status'] === 'string' ? answerData['status'] : 'RUNNING'
    const done = answerData['done'] === true
    setJob(prev => {
      const base = prev ?? emptyJob(String(answerData['jobId'] ?? ''))
      const last = [...logs].reverse().map(parseProgressLine).find(line => line !== null)
      const result = typeof answerData['result'] === 'object' && answerData['result'] !== null ? (answerData['result'] as Record<string, unknown>) : {}
      return {
        ...base,
        status: status as ArchiveJob['status'],
        done,
        processed: last?.done ?? Number(result['processed'] ?? base.processed),
        newArchived: last?.fresh ?? Number(result['newArchived'] ?? base.newArchived),
        skippedDuplicates: last?.skipped ?? Number(result['skippedDuplicates'] ?? base.skippedDuplicates),
        failures: last?.failed ?? Number(result['failures'] ?? base.failures),
        error: typeof answerData['error'] === 'string' ? answerData['error'] : '',
      }
    })
    if (!done) return
    stopPolling()
    if (status === 'FAILED') setSummary({ text: String(answerData['error'] ?? ''), bad: true })
    else if (status === 'CANCELLED') setSummary({ text: dict['archive.cancelled'], bad: false })
    else {
      const result = typeof answerData['result'] === 'object' && answerData['result'] !== null ? (answerData['result'] as Record<string, unknown>) : {}
      setSummary({
        text: format(dict['archive.collectSummary'], {
          archived: Number(result['newArchived'] ?? 0),
          skipped: Number(result['skippedDuplicates'] ?? 0),
          failed: Number(result['failures'] ?? 0),
        }),
        bad: false,
      })
      void loadResults(0)
      setOffset(0)
    }
  }

  function stopPolling(): void {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  async function collect(): Promise<void> {
    setError(null)
    setSummary(null)
    const params: Parameters<BridgeClient['archiveStart']>[0] = { accountId, folder, outputDirectory: output }
    if (start !== '') params['start'] = dayStart(start)
    if (end !== '') params['end'] = dayEnd(end)
    const answer = await bridge.archiveStart(params)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['archive.collectAction']))
      return
    }
    const jobId = String(answer.data['jobId'] ?? '')
    cursorRef.current = 0
    setJob(emptyJob(jobId))
    pollRef.current = window.setInterval(() => {
      void poll(jobId)
    }, POLL_MS)
  }

  async function poll(jobId: string): Promise<void> {
    const answer = await bridge.archiveStatus(jobId, cursorRef.current)
    if (!answer.ok) return
    advance(answer.data)
  }

  async function cancelJob(): Promise<void> {
    if (job === null) return
    const answer = await bridge.archiveCancel(job.jobId)
    if (!answer.ok) setError(actionable(dict, answer, dict['archive.cancel']))
  }

  async function openDetail(message: ArchiveMessage): Promise<void> {
    setDetail(null)
    const answer = await bridge.archiveDetail(message.id)
    if (!answer.ok) {
      setError(actionable(dict, answer, dict['archive.detailAction']))
      return
    }
    setDetail(asArchiveMessage(answer.data))
  }

  const running = job !== null && !job.done
  const canCollect = accountId !== '' && output !== '' && !running

  return (
    <div>
      <div className="ml-grid2">
        <div>
          <span className="ml-label">{dict['archive.account']}</span>
          <Select
            label={dict['archive.account']}
            value={accountId}
            options={accounts.map(account => ({ value: account.id, label: account.email }))}
            onChange={setAccountId}
          />
        </div>
        <div>
          <span className="ml-label">{dict['archive.folder']}</span>
          <Select label={dict['archive.folder']} value={folder} options={folders.map(name => ({ value: name, label: name }))} onChange={setFolder} />
        </div>
        <div>
          <span className="ml-label">{dict['archive.range']}</span>
          <div className="ml-row">
            <input type="date" className="ml-input" aria-label={dict['archive.from']} value={start} onChange={event => setStart(event.target.value)} />
            <span className="ml-mut">–</span>
            <input type="date" className="ml-input" aria-label={dict['archive.to']} value={end} onChange={event => setEnd(event.target.value)} />
          </div>
        </div>
        <div>
          <span className="ml-label">{dict['archive.output']}</span>
          <div className="ml-row">
            <button type="button" className="ml-btn" onClick={() => void pickOutput()}>
              <Computer />
              {dict['archive.selectOutput']}
            </button>
            {/* The chosen path is also an input: a typed directory works where no
                native picker exists (browser host) and spares the system dialog. */}
            <input
              type="text"
              className="ml-input ml-grow"
              aria-label={dict['archive.output']}
              placeholder={dict['archive.outputPlaceholder']}
              value={output}
              onChange={event => setOutput(event.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="ml-actions">
        <button type="button" className="ml-btn ml-btn-primary" disabled={!canCollect} onClick={() => void collect()}>
          {dict['archive.collect']}
        </button>
        {running && (
          <button type="button" className="ml-btn" onClick={() => void cancelJob()}>
            {dict['archive.cancel']}
          </button>
        )}
        <span className="ml-grow" />
        {error !== null && (
          <p className="ml-alert" role="alert">
            {error}
          </p>
        )}
        {summary !== null && (
          <p className={`ml-alert${summary.bad ? '' : ' ml-alert-success'}`} role="status">
            {summary.text}
          </p>
        )}
      </div>

      {job !== null && (
        <div className="ml-grid4">
          <div className="ml-stat">
            <div className="ml-stat-num">{job.processed}</div>
            <div className="ml-stat-label">{dict['archive.processed']}</div>
          </div>
          <div className="ml-stat">
            <div className="ml-stat-num">{job.newArchived}</div>
            <div className="ml-stat-label">{dict['archive.new']}</div>
          </div>
          <div className="ml-stat">
            <div className="ml-stat-num">{job.skippedDuplicates}</div>
            <div className="ml-stat-label">{dict['archive.duplicates']}</div>
          </div>
          <div className="ml-stat">
            <div className="ml-stat-num">{job.failures}</div>
            <div className="ml-stat-label">{dict['archive.failed']}</div>
          </div>
        </div>
      )}

      <p className="ml-card-title">{dict['archive.results']}</p>
      <table className="ml-table">
        <thead>
          <tr>
            <th>{dict['compose.subject']}</th>
            <th>{dict['archive.sender']}</th>
            <th>{dict['archive.folder']}</th>
            <th>{dict['archive.archivedAt']}</th>
          </tr>
        </thead>
        <tbody>
          {results.map(message => (
            <tr key={message.id} className="ml-row-click" onClick={() => void openDetail(message)}>
              <td>{message.subject === '' ? dict['compose.noSubject'] : message.subject}</td>
              <td>{message.sender}</td>
              <td>{message.folder}</td>
              <td>{formatDateTime(message.archivedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {results.length === 0 && <p className="ml-empty">{dict['records.emptyTasks']}</p>}

      <div className="ml-pager">
        <button type="button" className="ml-btn ml-btn-sm" disabled={offset === 0} onClick={() => pageTo(offset - PAGE_SIZE)}>
          {dict['common.previous']}
        </button>
        <span className="ml-pageinfo">{format(dict['common.page'], { page: Math.floor(offset / PAGE_SIZE) + 1 })}</span>
        <button type="button" className="ml-btn ml-btn-sm" disabled={results.length < PAGE_SIZE} onClick={() => pageTo(offset + PAGE_SIZE)}>
          {dict['common.next']}
        </button>
      </div>

      {detail !== null && (
        <div className="ml-card">
          <p className="ml-card-title">
            {detail.subject === '' ? dict['compose.noSubject'] : detail.subject}
            <button type="button" className="ml-chip-x" aria-label={closeLabel} onClick={() => setDetail(null)}>
              <Close />
            </button>
          </p>
          <dl className="ml-dl">
            <div className="ml-dl-row">
              <dt>{dict['archive.sender']}</dt>
              <dd>{detail.sender}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['records.recipients']}</dt>
              <dd>{detail.recipients.length > 0 ? detail.recipients.join(', ') : dict['common.none']}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['records.sentAt']}</dt>
              <dd>{formatDateTime(detail.sentAt)}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['archive.receivedAt']}</dt>
              <dd>{formatDateTime(detail.receivedAt)}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['archive.hasAttachment']}</dt>
              <dd>{detail.hasAttachment ? dict['records.statusSuccess'] : dict['common.none']}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['archive.emlPath']}</dt>
              <dd>{detail.emlPath}</dd>
            </div>
            <div className="ml-dl-row">
              <dt>{dict['compose.previewTitle']}</dt>
              <dd>{detail.bodyPreview}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  )

  function pageTo(next: number): void {
    setOffset(Math.max(0, next))
    void loadResults(Math.max(0, next))
  }

  async function pickOutput(): Promise<void> {
    const path = await bridge.pickPath('directory')
    if (path !== null) setOutput(path)
  }
}

/** `YYYY-MM-DD` → the local day's midnight, as an ISO instant (R38 按本地日界展开). */
export function dayStart(date: string): string {
  return boundsOf(date, 0, 0, 0, 0)
}

/** `YYYY-MM-DD` → the local day's last millisecond, as an ISO instant. */
export function dayEnd(date: string): string {
  return boundsOf(date, 23, 59, 59, 999)
}

function boundsOf(date: string, hours: number, minutes: number, seconds: number, ms: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (match === null) return date
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hours, minutes, seconds, ms)
  return parsed.toISOString()
}

