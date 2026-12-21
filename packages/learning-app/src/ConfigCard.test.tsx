import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfigCard } from './ConfigCard.js'
import { dictionary } from './i18n.js'
import { CONFIGURED, fail, makeBridge, ok, renderWithBridge } from './TestSupport.js'
import type { ConfigStatusView } from './types.js'

const dict = dictionary('zh')

afterEach(() => {
  cleanup()
})

function renderCard(bridge = makeBridge(), status: ConfigStatusView = CONFIGURED): void {
  renderWithBridge(
    <ConfigCard
      dict={dict}
      status={status}
      onStatusChanged={vi.fn(() => Promise.resolve())}
      refreshProgress={vi.fn(() => Promise.resolve())}
    />,
    bridge,
  )
}

describe('ConfigCard', () => {
  it('choosing a JSON file sends learning_config_save with the file text', async () => {
    const configSave = vi.fn(() => Promise.resolve(ok({ baseUrl: 'https://learn.example.com' })))
    const bridge = makeBridge({ configSave })
    renderCard(bridge, { configured: false, baseUrl: '', passkeyConfigured: false })
    const text = '{"urls":{"baseUrl":"https://learn.example.com/"},"lessonType":{}}'
    const file = new File([text], 'netschool-headers.json', { type: 'application/json' })
    fireEvent.change(screen.getByLabelText(dict['config.pick']), { target: { files: [file] } })
    await waitFor(() => expect(configSave).toHaveBeenCalledTimes(1))
    expect(configSave).toHaveBeenCalledWith(text)
  })

  it("choosing a file still sends its text when the reset empties the input's live FileList (a real browser)", async () => {
    // Found on the real host 2026-12-22: `input.files` is a live view, so
    // resetting `value` before the File is taken leaves nothing to read.
    const configSave = vi.fn(() => Promise.resolve(ok({ baseUrl: 'https://learn.example.com' })))
    const bridge = makeBridge({ configSave })
    renderCard(bridge, { configured: false, baseUrl: '', passkeyConfigured: false })
    const text = '{"urls":{"baseUrl":"https://learn.example.com/"}}'
    const file = new File([text], 'netschool-headers.json', { type: 'application/json' })
    const input = screen.getByLabelText(dict['config.pick']) as HTMLInputElement
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    let cleared = false
    Object.defineProperty(input, 'files', { configurable: true, get: () => (cleared ? [] : [file]) })
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => '',
      set: (next: string) => {
        cleared = next === ''
        valueSetter?.call(input, next)
      },
    })
    fireEvent.change(input)
    await waitFor(() => expect(configSave).toHaveBeenCalledTimes(1))
    expect(configSave).toHaveBeenCalledWith(text)
    expect(cleared).toBe(true)
  })

  it('a saved config flips the chip to 已配置 with the platform URL', async () => {
    const bridge = makeBridge()
    renderCard(bridge, CONFIGURED)
    expect(screen.getByText(dict['config.statusOk'])).toBeTruthy()
    expect(screen.getByText('https://learn.example.com')).toBeTruthy()
  })

  it('清除配置 sends learning_config_clear and reloads the status', async () => {
    const configClear = vi.fn(() => Promise.resolve(ok({ cleared: true })))
    const bridge = makeBridge({ configClear })
    const onStatusChanged = vi.fn(() => Promise.resolve())
    renderWithBridge(
      <ConfigCard dict={dict} status={CONFIGURED} onStatusChanged={onStatusChanged} refreshProgress={vi.fn(() => Promise.resolve())} />,
      bridge,
    )
    fireEvent.click(screen.getByRole('button', { name: dict['config.clear'] }))
    await waitFor(() => expect(configClear).toHaveBeenCalledTimes(1))
    expect(onStatusChanged).toHaveBeenCalledTimes(1)
  })

  it('保存并刷新 seals the PASSKEY, reloads the status and refreshes progress', async () => {
    const passkeySet = vi.fn(() => Promise.resolve(ok({ passkeyConfigured: true })))
    const bridge = makeBridge({ passkeySet })
    const onStatusChanged = vi.fn(() => Promise.resolve())
    const refreshProgress = vi.fn(() => Promise.resolve())
    renderWithBridge(
      <ConfigCard dict={dict} status={CONFIGURED} onStatusChanged={onStatusChanged} refreshProgress={refreshProgress} />,
      bridge,
    )
    const raw = '  Cookie: a=1; m0biletoken=tok  '
    fireEvent.change(screen.getByLabelText(dict['config.passkey']), { target: { value: raw } })
    fireEvent.click(screen.getByRole('button', { name: dict['config.savePasskey'] }))
    await waitFor(() => expect(passkeySet).toHaveBeenCalledTimes(1))
    expect(passkeySet).toHaveBeenCalledWith('Cookie: a=1; m0biletoken=tok')
    await waitFor(() => expect(refreshProgress).toHaveBeenCalledTimes(1))
    expect(onStatusChanged).toHaveBeenCalledTimes(1)
  })

  it('忘记密钥 sends learning_passkey_clear', async () => {
    const passkeyClear = vi.fn(() => Promise.resolve(ok({ passkeyConfigured: false })))
    const bridge = makeBridge({ passkeyClear })
    renderCard(bridge)
    fireEvent.click(screen.getByRole('button', { name: dict['config.forgetPasskey'] }))
    await waitFor(() => expect(passkeyClear).toHaveBeenCalledTimes(1))
  })

  it('a rejected config file shows the mapped error and keeps the chip', async () => {
    const configSave = vi.fn(() => Promise.resolve(fail('CONFIG_INVALID', 'missing urls.baseUrl')))
    const bridge = makeBridge({ configSave })
    renderCard(bridge, { configured: false, baseUrl: '', passkeyConfigured: false })
    const file = new File(['{}'], 'netschool-headers.json', { type: 'application/json' })
    fireEvent.change(screen.getByLabelText(dict['config.pick']), { target: { files: [file] } })
    expect((await screen.findByRole('alert')).textContent).toContain('配置文件无效：missing urls.baseUrl')
    expect(screen.getByText(dict['config.statusNone'])).toBeTruthy()
  })

  it('an unreadable file surfaces the read failure', async () => {
    const bridge = makeBridge()
    renderCard(bridge)
    const unreadable = new File([], 'broken.json', { type: 'application/json' })
    unreadable.text = () => Promise.reject(new Error('gone'))
    fireEvent.change(screen.getByLabelText(dict['config.pick']), { target: { files: [unreadable] } })
    expect((await screen.findByRole('alert')).textContent).toContain(dict['config.readFailed'])
  })
})
