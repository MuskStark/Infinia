import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailBridgeProvider } from './bridge/react.js'
import { zh } from './i18n/zh.js'
import { ACCOUNTS, makeBridge, ok, renderInFrame } from './TestSupport.js'
import { ArchiveTab, dayEnd, dayStart } from './tabs/ArchiveTab.js'

const dict = zh

const MESSAGES = Array.from({ length: 26 }, (_unused, index) => ({
  id: `m${index + 1}`,
  accountEmail: 'one@x.com',
  folder: 'INBOX',
  subject: `Quarterly report ${index + 1}`,
  sender: 'sender@x.com',
  recipients: { to: ['me@x.com'], cc: [], bcc: [] },
  sentAt: '2026-12-20T10:00:00.000Z',
  receivedAt: '2026-12-20T10:00:01.000Z',
  archivedAt: '2026-12-21T08:00:00.000Z',
  hasAttachment: index === 0,
  bodyPreview: 'hello world',
  emlPath: `/out/account-a1/folder-abc/Quarterly_report_${index + 1}_42.eml`,
}))

function renderArchive(bridge = makeBridge()): void {
  renderInFrame(
    <MailBridgeProvider client={bridge}>
      <ArchiveTab accounts={ACCOUNTS} dict={dict} closeLabel={dict['common.close']} />
    </MailBridgeProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('archive day bounds (R38)', () => {
  it('expands a date input to the local day bounds', () => {
    const start = dayStart('2026-12-21')
    const end = dayEnd('2026-12-21')
    const startDate = new Date(start)
    const endDate = new Date(end)
    // Local midnight and local last-millisecond of that day.
    expect(startDate.getFullYear()).toBe(2026)
    expect(startDate.getMonth()).toBe(11)
    expect(startDate.getDate()).toBe(21)
    expect(startDate.getHours()).toBe(0)
    expect(start.endsWith('.000Z')).toBe(true)
    expect(endDate.getDate()).toBe(21)
    expect(endDate.getHours()).toBe(23)
    expect(endDate.getMinutes()).toBe(59)
    expect(end.endsWith('.999Z')).toBe(true)
  })
})

describe('archive collect (R38, R28)', () => {
  function runningBridge(): ReturnType<typeof makeBridge> {
    return makeBridge({
      imapFolders: vi.fn(() => Promise.resolve(ok({ folders: ['INBOX', 'Archive/2026', 'Sent'] }))),
      archiveQuery: vi.fn((params: { offset?: number; limit?: number }) =>
        Promise.resolve(
          ok({
            messages: MESSAGES.slice(
              params.offset ?? 0,
              (params.offset ?? 0) + (params.limit ?? 25),
            ),
          }),
        ),
      ),
      archiveStart: vi.fn(() => Promise.resolve(ok({ jobId: 'job-1' }))),
      archiveStatus: vi
        .fn()
        .mockResolvedValueOnce(ok({ jobId: 'job-1', status: 'RUNNING', done: false, cursor: 0, logs: ['3/10 new=2 skipped=1 failed=0'] }))
        .mockResolvedValueOnce(
          ok({ jobId: 'job-1', status: 'DONE', done: true, cursor: 1, logs: ['10/10 new=8 skipped=1 failed=1'], result: { newArchived: 8, skippedDuplicates: 1, failures: 1 } }),
        ),
    })
  }

  it('starts a job, polls every second, feeds the four-cell grid, and shows the summary', async () => {
    vi.useFakeTimers()
    const bridge = runningBridge()
    renderArchive(bridge)
    await act(async () => {})

    // Folders load on mount with INBOX default; results table paginates at 25.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getAllByRole('row').length).toBe(26) // header + 25 rows

    vi.mocked(bridge.pickPath).mockResolvedValue('/Users/u/archive-out')
    fireEvent.click(screen.getByRole('button', { name: dict['archive.selectOutput'] }))
    await act(async () => {
      await Promise.resolve()
    })

    const collect = screen.getByRole('button', { name: '开始收取' }) as HTMLButtonElement
    expect(collect.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(collect)
      await Promise.resolve()
    })
    expect(vi.mocked(bridge.archiveStart)).toHaveBeenCalledWith({ accountId: 'a1', folder: 'INBOX', outputDirectory: '/Users/u/archive-out' })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(vi.mocked(bridge.archiveStatus)).toHaveBeenCalledWith('job-1', 0)
    expect(screen.getByText('3')).toBeTruthy() // processed cell

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    // Done: summary line, grid keeps the last values, polling stops, results reload.
    expect(screen.getByText('新增归档 8，跳过重复 1，失败 1')).toBeTruthy()
    expect(screen.getByText('8')).toBeTruthy()
    expect(vi.mocked(bridge.archiveStatus)).toHaveBeenCalledTimes(2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(vi.mocked(bridge.archiveStatus)).toHaveBeenCalledTimes(2)
  })

  it('a date range is sent as local day-bound instants', async () => {
    vi.useFakeTimers()
    const bridge = runningBridge()
    renderArchive(bridge)
    await act(async () => {})
    vi.mocked(bridge.pickPath).mockResolvedValue('/out')
    fireEvent.click(screen.getByRole('button', { name: dict['archive.selectOutput'] }))
    await act(async () => {})
    fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '2026-12-07' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '开始收取' }))
      await Promise.resolve()
    })
    const params = vi.mocked(bridge.archiveStart).mock.calls[0]?.[0]
    const startDate = new Date(String(params?.['start']))
    const endDate = new Date(String(params?.['end']))
    expect(startDate.getDate()).toBe(1)
    expect(startDate.getHours()).toBe(0)
    expect(endDate.getDate()).toBe(7)
    expect(endDate.getHours()).toBe(23)
  })

  it('cancel asks the host to cancel and reports the cancelled state', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      archiveStart: vi.fn(() => Promise.resolve(ok({ jobId: 'job-2' }))),
      archiveStatus: vi.fn(() => Promise.resolve(ok({ jobId: 'job-2', status: 'CANCELLED', done: true, cursor: 1, logs: [] }))),
      archiveCancel: vi.fn(() => Promise.resolve(ok({ jobId: 'job-2' }))),
    })
    renderArchive(bridge)
    await act(async () => {})
    vi.mocked(bridge.pickPath).mockResolvedValue('/out')
    fireEvent.click(screen.getByRole('button', { name: dict['archive.selectOutput'] }))
    await act(async () => {})
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '开始收取' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '取消' }))
      await Promise.resolve()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(screen.getByText('已取消收取')).toBeTruthy()
  })

  it('a result row opens the detail with the eml path', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      archiveQuery: vi.fn(() => Promise.resolve(ok({ messages: [MESSAGES[0]] }))),
      archiveDetail: vi.fn(() => Promise.resolve(ok({ ...MESSAGES[0], emlPath: '/out/subject_42.eml' }))),
    })
    renderArchive(bridge)
    await act(async () => {})
    fireEvent.click(screen.getByText('Quarterly report 1'))
    await act(async () => {
      await Promise.resolve()
    })
    expect(vi.mocked(bridge.archiveDetail)).toHaveBeenCalledWith('m1')
    expect(screen.getByText('/out/subject_42.eml')).toBeTruthy()
    expect(screen.getByText('hello world')).toBeTruthy()
  })
})
