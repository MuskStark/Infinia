import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialog } from './ConfirmationDialog.js'
import { renderInFrame } from './TestSupport.js'
import { zh } from './i18n/zh.js'
import type { PreparedSend } from './types.js'

const dict = zh

function prepared(overrides: Partial<PreparedSend> = {}): PreparedSend {
  return {
    confirmationId: 'cf-1',
    expiresAt: '2026-12-21T07:30:00.000Z',
    summary: [
      { group: null, label: 'account', value: 'a1' },
      { group: null, label: 'mode', value: 'ATTACHMENT_TAGS' },
      { group: null, label: 'messages', value: '2' },
      { group: null, label: 'ignored_files', value: 'README' },
      { group: null, label: 'skipped_tags', value: 'West (No primary recipients)' },
      { group: 'East', label: 'to', value: 'carol@x.com, a@x.com' },
      { group: 'East', label: 'cc', value: '' },
      { group: 'East', label: 'tag_attachments', value: 'report_East.pdf' },
      { group: 'West', label: 'to', value: 'bob@x.com' },
      { group: 'West', label: 'subject', value: 'Q1' },
    ],
    messageCount: 2,
    ...overrides,
  }
}

function renderDialog(props: Partial<Parameters<typeof ConfirmationDialog>[0]> = {}): void {
  renderInFrame(
    <ConfirmationDialog
      prepared={prepared()}
      dict={dict}
      closeLabel={dict['common.close']}
      busy={false}
      onReject={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
  )
}

afterEach(() => {
  cleanup()
})

describe('ConfirmationDialog (R34)', () => {
  it('renders meta rows as label: value, modes through conf.mode_*, and the message count', () => {
    renderDialog()
    expect(screen.getByRole('dialog', { name: '确认发送' })).toBeTruthy()
    expect(screen.getByText('账户')).toBeTruthy()
    expect(screen.getByText('a1')).toBeTruthy()
    expect(screen.getByText('按附件标签')).toBeTruthy()
    expect(screen.getByText('忽略文件')).toBeTruthy()
    expect(screen.getByText('共 2 封独立邮件')).toBeTruthy()
  })

  it('group titles show `<group> · N 位收件人` from the to row', () => {
    renderDialog()
    expect(screen.getByText('East · 2 位收件人')).toBeTruthy()
    expect(screen.getByText('West · 1 位收件人')).toBeTruthy()
  })

  it('empty values render 「无」 inside a group', () => {
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'East · 2 位收件人' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('抄送')
    expect(dialog.textContent).toContain('无')
    expect(dialog.textContent).toContain('report_East.pdf')
  })

  it('a synthetic Message N group is localized via confirmation.messageN', () => {
    renderDialog({
      prepared: prepared({
        summary: [
          { group: 'Message 1', label: 'to', value: 'a@x.com' },
          { group: 'Message 2', label: 'to', value: 'b@x.com' },
        ],
      }),
    })
    expect(screen.getByText('第 1 封 · 1 位收件人')).toBeTruthy()
    expect(screen.getByText('第 2 封 · 1 位收件人')).toBeTruthy()
  })

  it('shows the expiry line with the local time', () => {
    renderDialog()
    // The machine's local zone renders the same instant differently; assert the shape.
    expect(screen.getByText(/有效期至 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeTruthy()
  })

  it('reject and confirm buttons call their handlers; busy disables both', () => {
    const onReject = vi.fn()
    const onConfirm = vi.fn()
    renderDialog({ onReject, onConfirm })
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    expect(onReject).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '确认发送' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)

    cleanup()
    renderDialog({ busy: true })
    const reject = screen.getByRole('button', { name: '拒绝' }) as HTMLButtonElement
    const confirm = screen.getByRole('button', { name: '加载中…' }) as HTMLButtonElement
    expect(reject.disabled).toBe(true)
    expect(confirm.disabled).toBe(true)
  })
})
