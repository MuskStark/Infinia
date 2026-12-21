import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BridgeClient } from './bridge/client.js'
import { MailBridgeProvider } from './bridge/react.js'
import { renderInFrame } from './TestSupport.js'
import { BatchTab } from './tabs/BatchTab.js'
import { zh } from './i18n/zh.js'
import { ACCOUNTS, makeBridge, ok } from './TestSupport.js'

const dict = zh

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Directory + group tag + body → previewable. */
async function makePreviewable(bridge: BridgeClient): Promise<void> {
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: dict['batch.selectDirectory'] }))
  await act(async () => {
    await Promise.resolve()
  })
  vi.mocked(bridge.pickPath).mockResolvedValue('/att/dir')
  fireEvent.click(screen.getByRole('button', { name: dict['batch.selectDirectory'] }))
  await act(async () => {
    await Promise.resolve()
  })
  fireEvent.click(screen.getByRole('button', { name: dict['batch.recipientGroups'] }))
  await act(async () => {})
  fireEvent.click(screen.getByRole('option', { name: 'Customer' }))
  const surface = screen.getByRole('textbox', { name: dict['compose.bodyPlaceholder'] })
  surface.innerHTML = '<p>batch body</p>'
  fireEvent.input(surface)
}

describe('batch preview (R36)', () => {
  it('recomputes the preview with a 450 ms debounce; a change inside the window restarts it', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      batchPreview: vi.fn(() =>
        Promise.resolve(ok({
          messages: [
            { attachmentTag: 'East', to: ['carol@x.com'], cc: [], tagAttachments: ['report_East.pdf'], commonAttachments: [] },
            { attachmentTag: 'West', to: ['bob@x.com'], cc: [], tagAttachments: ['quarter_West.pdf'], commonAttachments: [] },
          ],
          ignoredFiles: ['README'],
          skippedTags: [{ attachmentTag: 'Empty', reason: 'No primary recipients' }],
          messageCount: 2,
        })),
      ),
    })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <BatchTab accounts={ACCOUNTS} dict={dict} closeLabel={dict['common.close']} />
      </MailBridgeProvider>,
    )
    await act(async () => {})
    await makePreviewable(bridge)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(vi.mocked(bridge.batchPreview)).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(vi.mocked(bridge.batchPreview)).toHaveBeenCalledTimes(1)
    expect(screen.getByText('附件标签: East')).toBeTruthy()
    expect(screen.getByText('carol@x.com')).toBeTruthy()
    expect(screen.getByText('忽略文件: README')).toBeTruthy()
    expect(screen.getByText('Empty（No primary recipients）')).toBeTruthy()
    expect(screen.getByRole('button', { name: '生成并检查 2 封邮件' })).toBeTruthy()

    // A new param restarts the debounce window and drops the stale preview.
    fireEvent.change(screen.getByLabelText('主题'), { target: { value: 'Q2' } })
    expect(screen.queryByText('附件标签: East')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    expect(vi.mocked(bridge.batchPreview)).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(vi.mocked(bridge.batchPreview)).toHaveBeenCalledTimes(2)
    const previewParams = vi.mocked(bridge.batchPreview).mock.calls[1]?.[0]
    expect(previewParams).toMatchObject({ inputDirectory: '/att/dir', recipientGroupTagIds: ['t2'], subject: 'Q2' })
  })

  it('prepare is byte-identical to the last preview plus mode/accountId; review needs messageCount > 0', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge({
      batchPreview: vi.fn(() =>
        Promise.resolve(
          ok({
            messages: [{ attachmentTag: 'East', to: ['carol@x.com'], cc: [], tagAttachments: [], commonAttachments: [] }],
            ignoredFiles: [],
            skippedTags: [],
            messageCount: 1,
          }),
        ),
      ),
    })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <BatchTab accounts={ACCOUNTS} dict={dict} closeLabel={dict['common.close']} />
      </MailBridgeProvider>,
    )
    await act(async () => {})
    await makePreviewable(bridge)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })

    const reviewButton = screen.getByRole('button', { name: '生成并检查 1 封邮件' }) as HTMLButtonElement
    expect(reviewButton.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(reviewButton)
      await Promise.resolve()
    })
    expect(screen.getByRole('dialog', { name: '确认发送' })).toBeTruthy()

    const previewCall = vi.mocked(bridge.batchPreview).mock.calls[0]?.[0] as unknown as Record<string, unknown>
    const prepareCall = vi.mocked(bridge.sendPrepare).mock.calls[0]?.[0] as unknown as Record<string, unknown>
    expect(prepareCall['mode']).toBe('batch')
    expect(prepareCall['accountId']).toBe('a1')
    const { mode, accountId, ...prepareRest } = prepareCall
    void mode
    void accountId
    expect(JSON.stringify(previewCall)).toBe(JSON.stringify(prepareRest))
    expect(vi.mocked(bridge.sendConfirm)).not.toHaveBeenCalled()
  })

  it('messageCount 0 keeps the review button disabled', async () => {
    vi.useFakeTimers()
    const bridge = makeBridge()
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <BatchTab accounts={ACCOUNTS} dict={dict} closeLabel={dict['common.close']} />
      </MailBridgeProvider>,
    )
    await act(async () => {})
    await makePreviewable(bridge)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })
    const reviewButton = screen.getByRole('button', { name: '生成并检查 0 封邮件' }) as HTMLButtonElement
    expect(reviewButton.disabled).toBe(true)
  })
})
