import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailBridgeProvider } from './bridge/react.js'
import { zh } from './i18n/zh.js'
import { makeBridge, ok, renderInFrame } from './TestSupport.js'
import { RecordsTab, statusLabel } from './tabs/RecordsTab.js'

const dict = zh

const TASK = { confirmationId: 'cf-abc-123', mode: 'ATTACHMENT_TAGS', status: 'COMPLETED', updatedAt: '2026-12-21T06:30:00.000Z', accountId: 'a1' }

const MESSAGES = [
  { id: 's1', subject: 'Q1 report', accountEmail: 'one@x.com', status: 'SUCCESS', sentAt: '2026-12-21T06:30:05.000Z', errorMessage: '', recipients: ['a@x.com', 'b@x.com', 'c@x.com', 'd@x.com', 'e@x.com'] },
  { id: 's2', subject: '', accountEmail: 'one@x.com', status: 'FAILED', sentAt: '2026-12-21T06:30:06.000Z', errorMessage: 'SMTP connection failed', recipients: ['bad@x.com'] },
]

afterEach(() => {
  cleanup()
})

describe('records tab (R39)', () => {
  it('shows tasks with mode/status chips, the subtitle counts, and no retry control anywhere', async () => {
    const bridge = makeBridge({ recordsQuery: vi.fn(() => Promise.resolve(ok({ tasks: [TASK], messages: MESSAGES }))) })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <RecordsTab dict={dict} />
      </MailBridgeProvider>,
    )
    await waitFor(() => expect(screen.getByText('cf-abc-123')).toBeTruthy())
    expect(screen.getByText('共 1 个任务 · 2 封邮件')).toBeTruthy()
    expect(screen.getByText('按附件标签')).toBeTruthy()
    expect(screen.getAllByText('已完成').length).toBeGreaterThanOrEqual(1) // task chip and/or the filter option
    expect(screen.getAllByText('已发送').length).toBeGreaterThanOrEqual(1) // SUCCESS message chip
    // No retry control anywhere (test-pinned in the digest).
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull()
  })

  it('a task row expands via recordsQuery({confirmationId}) and shows 3 recipients + overflow', async () => {
    const bridge = makeBridge({
      recordsQuery: vi.fn((params: { confirmationId?: string }) =>
        Promise.resolve(
          params.confirmationId === undefined
            ? ok({ tasks: [TASK], messages: [] })
            : ok({ tasks: [], messages: MESSAGES }),
        ),
      ),
    })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <RecordsTab dict={dict} />
      </MailBridgeProvider>,
    )
    await waitFor(() => expect(screen.getByText('cf-abc-123')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '展开任务明细' }))
    await waitFor(() => expect(vi.mocked(bridge.recordsQuery)).toHaveBeenCalledWith({ confirmationId: 'cf-abc-123', limit: 100 }))
    expect(screen.getByText('Q1 report')).toBeTruthy()
    expect(screen.getByText('无主题')).toBeTruthy()
    expect(screen.getByText(/a@x.com, b@x.com, c@x.com \+2/)).toBeTruthy()
    expect(screen.getAllByText(/SMTP connection failed/).length).toBeGreaterThanOrEqual(1) // detail and/or messages table
    // Collapse again.
    fireEvent.click(screen.getByRole('button', { name: '展开任务明细' }))
    expect(screen.queryByText('Q1 report')).toBeNull()
  })

  it('an empty expanded task shows the per-task empty state; search reloads with the query', async () => {
    const bridge = makeBridge({
      recordsQuery: vi.fn((params: { confirmationId?: string; query?: string }) => {
        if (params.confirmationId !== undefined) return Promise.resolve(ok({ tasks: [], messages: [] }))
        if (params.query !== undefined) return Promise.resolve(ok({ tasks: [TASK], messages: [] }))
        return Promise.resolve(ok({ tasks: [TASK], messages: [] }))
      }),
    })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <RecordsTab dict={dict} />
      </MailBridgeProvider>,
    )
    await waitFor(() => expect(screen.getByText('cf-abc-123')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '展开任务明细' }))
    await waitFor(() => expect(screen.getByText('该任务暂无邮件记录')).toBeTruthy())

    fireEvent.change(screen.getByLabelText(dict['records.search']), { target: { value: 'q1' } })
    fireEvent.click(screen.getAllByRole('button', { name: dict['common.search'] })[0] as HTMLButtonElement)
    await waitFor(() => expect(vi.mocked(bridge.recordsQuery)).toHaveBeenCalledWith(expect.objectContaining({ query: 'q1' })))
  })

  it('statusLabel maps the seven statuses + SUCCESS and falls back to the raw code', () => {
    expect(statusLabel(dict, 'PENDING')).toBe('待确认')
    expect(statusLabel(dict, 'SENDING')).toBe('发送中')
    expect(statusLabel(dict, 'COMPLETED')).toBe('已完成')
    expect(statusLabel(dict, 'PARTIAL_FAILED')).toBe('部分失败')
    expect(statusLabel(dict, 'FAILED')).toBe('失败')
    expect(statusLabel(dict, 'REJECTED')).toBe('已拒绝')
    expect(statusLabel(dict, 'EXPIRED')).toBe('已过期')
    expect(statusLabel(dict, 'SUCCESS')).toBe('已发送')
    expect(statusLabel(dict, 'WEIRD')).toBe('WEIRD')
  })
})
