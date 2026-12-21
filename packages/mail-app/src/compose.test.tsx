import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BridgeClient } from './bridge/client.js'
import { MailBridgeProvider } from './bridge/react.js'
import { ACCOUNTS, makeBridge, ok, renderInFrame } from './TestSupport.js'
import { ComposeTab } from './tabs/ComposeTab.js'
import { zh } from './i18n/zh.js'
import { DRAFT_KEY } from './draft.js'

const dict = zh

/** The draft store of these tests. Node 26 pre-defines `window.localStorage` as `undefined` in jsdom, so the tests own it. */
const storage = new Map<string, string>()
const testStore = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
  clear: () => storage.clear(),
}

function renderCompose(bridge: BridgeClient): void {
  renderInFrame(
    <MailBridgeProvider client={bridge}>
      <ComposeTab accounts={ACCOUNTS} dict={dict} closeLabel={dict['common.close']} store={testStore} />
    </MailBridgeProvider>,
  )
}

/** Fills account + one recipient + a body so 检查并发送 enables. */
async function fillMinimum(bridge: BridgeClient): Promise<void> {
  await act(async () => {
    // default account a1 auto-selects; contacts list arrives
    await Promise.resolve()
  })
  const toInput = screen.getByLabelText('收件人')
  fireEvent.change(toInput, { target: { value: 'carol@x.com' } })
  fireEvent.keyDown(toInput, { key: 'Enter' })
  const surface = screen.getByRole('textbox', { name: dict['compose.bodyPlaceholder'] })
  surface.innerHTML = '<p>hello</p>'
  fireEvent.input(surface)
}

beforeEach(() => {
  testStore.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('compose review enablement (R33)', () => {
  it('starts disabled with the validation hint and enables once account, recipient and body are set', async () => {
    const bridge = makeBridge()
    renderCompose(bridge)
    await act(async () => {})
    const review = screen.getByRole('button', { name: '检查并发送' }) as HTMLButtonElement
    expect(review.disabled).toBe(true)
    expect(screen.getByText('请选择账户、收件人并填写正文')).toBeTruthy()

    await fillMinimum(bridge)
    expect(review.disabled).toBe(false)
    expect(screen.getByText('可以进入确认检查')).toBeTruthy()
    expect(screen.getByText('共 1 位收件人')).toBeTruthy()
  })

  it('tag mode requires a tag instead of a typed recipient', async () => {
    const bridge = makeBridge()
    renderCompose(bridge)
    await act(async () => {})
    fireEvent.click(screen.getByRole('radio', { name: '按联系人标签群发' }))
    await act(async () => {})
    const review = screen.getByRole('button', { name: '检查并发送' }) as HTMLButtonElement
    expect(review.disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '按联系人标签群发' }))
    fireEvent.click(screen.getByRole('option', { name: 'VIP' }))
    const surface = screen.getByRole('textbox', { name: dict['compose.bodyPlaceholder'] })
    surface.innerHTML = '<p>hello</p>'
    fireEvent.input(surface)
    expect(review.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(review)
      await Promise.resolve()
    })
    expect(vi.mocked(bridge.sendPrepare)).toHaveBeenCalledTimes(1)
    const params = vi.mocked(bridge.sendPrepare).mock.calls[0]?.[0]
    expect(params).toMatchObject({ mode: 'single', accountId: 'a1', recipientTagIds: ['t1'] })
    expect(params).not.toHaveProperty('to')
  })
})

describe('compose draft (R33)', () => {
  it('saves the normalised draft to localStorage after the 400 ms debounce', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge()
    renderCompose(bridge)
    await act(async () => {
      await Promise.resolve()
    })
    const toInput = screen.getByLabelText('收件人')
    fireEvent.change(toInput, { target: { value: 'Carol@X.com' } })
    fireEvent.keyDown(toInput, { key: 'Enter' })
    fireEvent.change(toInput, { target: { value: 'b@x.com' } })
    fireEvent.keyDown(toInput, { key: 'Enter' })
    const ccInput = screen.getByLabelText('抄送')
    fireEvent.change(ccInput, { target: { value: 'carol@x.com, d@x.com' } })
    fireEvent.keyDown(ccInput, { key: 'Enter' })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    const raw = testStore.getItem(DRAFT_KEY)
    expect(raw).not.toBeNull()
    const draft = JSON.parse(raw as string) as Record<string, unknown>
    expect(draft['to']).toEqual(['b@x.com', 'carol@x.com']) // the suggestion commits the contact's address; sorted by lowercase
    expect(draft['cc']).toEqual(['d@x.com']) // cc minus to
    expect(draft).not.toHaveProperty('attachments')
  })

  it('restores a saved draft on mount', async () => {
    testStore.setItem(
      DRAFT_KEY,
      JSON.stringify({ mode: 'direct', recipientTagIds: [], to: ['x@y.com'], cc: [], subject: '旧稿', html: '<p>旧</p>', text: '旧' }),
    )
    const bridge = makeBridge()
    renderCompose(bridge)
    await act(async () => {})
    expect((screen.getByLabelText('主题') as HTMLInputElement).value).toBe('旧稿')
    expect(screen.getByRole('textbox', { name: dict['compose.bodyPlaceholder'] }).textContent).toContain('旧')
  })
})

describe('compose confirmation and delivery (R34–R35, E7)', () => {
  it('review opens the confirmation dialog; confirm with SENDING polls every 2 s until the terminal alert', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      sendConfirm: vi.fn(() => Promise.resolve(ok({ confirmationId: 'cf-1', status: 'SENDING', sentCount: 0, totalCount: 2 }))),
      sendStatus: vi
        .fn()
        .mockResolvedValueOnce(ok({ confirmationId: 'cf-1', status: 'SENDING', sentCount: 1, totalCount: 2 }))
        .mockResolvedValueOnce(ok({ confirmationId: 'cf-1', status: 'COMPLETED', sentCount: 2, totalCount: 2, succeeded: 2, failed: 0 })),
    })
    renderCompose(bridge)
    await fillMinimum(bridge)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检查并发送' }))
      await Promise.resolve()
    })
    expect(screen.getByRole('dialog', { name: '确认发送' })).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '确认发送' }))
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('已发送 0 / 2')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(screen.getByText('已发送 1 / 2')).toBeTruthy()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(vi.mocked(bridge.sendStatus)).toHaveBeenCalledTimes(2)
    expect(screen.getByText('已发送 2，失败 0')).toBeTruthy()
    expect(screen.queryByText('已发送 1 / 2')).toBeNull()

    // Terminal: polling stops.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })
    expect(vi.mocked(bridge.sendStatus)).toHaveBeenCalledTimes(2)
  })

  it('a partial failure shows the warning-toned result', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      sendConfirm: vi.fn(() =>
        Promise.resolve(ok({ confirmationId: 'cf-1', status: 'PARTIAL_FAILED', sentCount: 2, totalCount: 2, succeeded: 1, failed: 1, failedRecipients: ['bad@x.com'] })),
      ),
    })
    renderCompose(bridge)
    await fillMinimum(bridge)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检查并发送' }))
      await Promise.resolve()
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '确认发送' }))
      await Promise.resolve()
    })
    const alert = screen.getByText('已发送 1，失败 1')
    expect(alert.className).not.toContain('ml-alert-success')
  })

  it('reject closes the dialog and calls send_reject', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge()
    renderCompose(bridge)
    await fillMinimum(bridge)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检查并发送' }))
      await Promise.resolve()
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
      await Promise.resolve()
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(vi.mocked(bridge.sendReject)).toHaveBeenCalledWith('cf-1')
    expect(vi.mocked(bridge.sendConfirm)).not.toHaveBeenCalled()
  })

  it('prepare params normalise recipients and drop cc members duplicated in to (E9)', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge()
    renderCompose(bridge)
    await act(async () => {})
    const toInput = screen.getByLabelText('收件人')
    for (const value of ['b@x', ' A@x ', 'a@x']) {
      fireEvent.change(toInput, { target: { value } })
      fireEvent.keyDown(toInput, { key: 'Enter' })
    }
    const ccInput = screen.getByLabelText('抄送')
    fireEvent.change(ccInput, { target: { value: 'a@x, d@x' } })
    fireEvent.keyDown(ccInput, { key: 'Enter' })
    const surface = screen.getByRole('textbox', { name: dict['compose.bodyPlaceholder'] })
    surface.innerHTML = '<p>hello</p>'
    fireEvent.input(surface)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检查并发送' }))
      await Promise.resolve()
    })
    const params = vi.mocked(bridge.sendPrepare).mock.calls[0]?.[0]
    expect(params).toMatchObject({ to: ['A@x', 'b@x'], cc: ['d@x'], accountId: 'a1' })
  })
})
