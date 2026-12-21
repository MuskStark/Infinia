import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailBridgeProvider } from './bridge/react.js'
import { zh } from './i18n/zh.js'
import { makeBridge, ok, renderInFrame } from './TestSupport.js'
import { AccountsTab } from './tabs/AccountsTab.js'
import type { AccountView } from './types.js'
import type { ToolResult } from './bridge/result.js'

const dict = zh

const ACCOUNT: AccountView = {
  id: 'a1',
  displayName: 'Work',
  email: 'work@x.com',
  smtp: { host: 'smtp.x.com', port: 465, security: 'ssl', timeoutSeconds: 30, skipCertVerify: false },
  imap: { host: 'imap.x.com', port: 993, security: 'ssl', skipCertVerify: false },
  isDefault: true,
  passwordConfigured: true,
}

function renderAccounts(bridge = makeBridge()): void {
  renderInFrame(
    <MailBridgeProvider client={bridge}>
      <AccountsTab accounts={[ACCOUNT]} dict={dict} closeLabel={dict['common.close']} reload={() => Promise.resolve()} />
    </MailBridgeProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('account settings (R40)', () => {
  it('test buttons are disabled on a fresh (unsaved) account with the save-first hint, and enabled on a saved one', async () => {
    renderAccounts()
    fireEvent.click(screen.getByRole('button', { name: '添加账户' }))
    expect(screen.getByText('保存账户后才能测试连接')).toBeTruthy()
    const testSmtp = screen.getByRole('button', { name: '测试 SMTP' }) as HTMLButtonElement
    const testImap = screen.getByRole('button', { name: '测试 IMAP' }) as HTMLButtonElement
    expect(testSmtp.disabled).toBe(true)
    expect(testImap.disabled).toBe(true)

    // Loading the saved account unlocks the tests.
    fireEvent.click(screen.getByRole('button', { name: /Work/ }))
    expect((screen.getByRole('button', { name: '测试 SMTP' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: '测试 IMAP' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText('保存账户后才能测试连接')).toBeNull()
  })

  it('a connection test reports success and surfaces failures through <动作>失败：<detail>', async () => {
    const bridge = makeBridge({
      accountTestSmtp: vi.fn(() => Promise.resolve(ok({}))),
      accountTestImap: vi.fn((): Promise<ToolResult> => Promise.resolve({ ok: false, code: 'IMAP_NOT_CONFIGURED', message: 'IMAP 未配置' })),
    })
    renderAccounts(bridge)
    fireEvent.click(screen.getByRole('button', { name: '测试 SMTP' }))
    await waitFor(() => expect(screen.getByText('连接成功')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '测试 IMAP' }))
    await waitFor(() => expect(screen.getByText('正在测试连接失败：IMAP 未配置')).toBeTruthy())
  })

  it('save sends the typed password once, clears the field, and a second save omits it (R2/E13)', async () => {
    const reload = vi.fn(() => Promise.resolve())
    const bridge = makeBridge({ accountSave: vi.fn(() => Promise.resolve(ok({ id: 'a1' }))), accountList: vi.fn(() => Promise.resolve(ok({ accounts: [ACCOUNT] }))) })
    renderInFrame(
      <MailBridgeProvider client={bridge}>
        <AccountsTab accounts={[ACCOUNT]} dict={dict} closeLabel={dict['common.close']} reload={reload} />
      </MailBridgeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /Work/ }))
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'new-secret' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(vi.mocked(bridge.accountSave)).toHaveBeenCalledTimes(1))
    const params = vi.mocked(bridge.accountSave).mock.calls[0]?.[0]
    expect(params).toMatchObject({ id: 'a1', displayName: 'Work', email: 'work@x.com', smtpPort: 465, smtpSecurity: 'ssl', smtpTimeoutSeconds: 30, imapHost: 'imap.x.com', password: 'new-secret' })
    // R40: save clears the password field.
    expect((screen.getByLabelText('密码') as HTMLInputElement).value).toBe('')
    expect(screen.getByText('账户已保存')).toBeTruthy()
    await waitFor(() => expect(reload).toHaveBeenCalled())

    // The cleared field saves without a password key: blank keeps the stored one.
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(vi.mocked(bridge.accountSave)).toHaveBeenCalledTimes(2))
    expect(vi.mocked(bridge.accountSave).mock.calls[1]?.[0]).not.toHaveProperty('password')
  })

  it('creating sends the password and no id', async () => {
    const bridge = makeBridge({ accountSave: vi.fn(() => Promise.resolve(ok({ id: 'a2' }))) })
    renderAccounts(bridge)
    fireEvent.click(screen.getByRole('button', { name: '添加账户' }))
    fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: 'Second' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'Second@X.com' } })
    fireEvent.change(screen.getByLabelText('SMTP 发件服务器'), { target: { value: 'smtp2.x.com' } })
    fireEvent.change(screen.getByLabelText('端口', { selector: '#ml-acc-smtp-port' }), { target: { value: '587' } })
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'pw' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(vi.mocked(bridge.accountSave)).toHaveBeenCalledTimes(1))
    const params = vi.mocked(bridge.accountSave).mock.calls[0]?.[0]
    expect(params).toMatchObject({ displayName: 'Second', email: 'second@x.com', password: 'pw', smtpPort: 587 })
    expect(params).not.toHaveProperty('id')
  })

  it('a client-side port check blocks the save without a call', async () => {
    const bridge = makeBridge({ accountSave: vi.fn(() => Promise.resolve(ok({ id: 'a2' }))) })
    renderAccounts(bridge)
    fireEvent.click(screen.getByRole('button', { name: '添加账户' }))
    fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: 'Second' } })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'second@x.com' } })
    fireEvent.change(screen.getByLabelText('SMTP 发件服务器'), { target: { value: 'smtp2.x.com' } })
    fireEvent.change(screen.getByLabelText('端口', { selector: '#ml-acc-smtp-port' }), { target: { value: '70000' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.getByText(/1–65535/)).toBeTruthy())
    expect(vi.mocked(bridge.accountSave)).not.toHaveBeenCalled()
  })

  it('make default calls account_set_default; delete goes through the confirm dialog', async () => {
    const bridge = makeBridge()
    renderAccounts(bridge)
    fireEvent.click(screen.getByRole('button', { name: /Work/ }))

    fireEvent.click(screen.getByRole('button', { name: '设为默认' }))
    await waitFor(() => expect(vi.mocked(bridge.accountSetDefault)).toHaveBeenCalledWith('a1'))

    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除账户' })
    expect(within(dialog as HTMLElement).getByText('确定删除该账户吗？')).toBeTruthy()
    fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(vi.mocked(bridge.accountDelete)).toHaveBeenCalledWith('a1'))
  })

  it('the skip-cert switches show the MITM warning while on', () => {
    renderAccounts()
    expect(screen.queryByRole('note')).toBeNull()
    const switches = screen.getAllByRole('checkbox', { name: '跳过 TLS 证书校验' })
    fireEvent.click(switches[0] as Element)
    expect(screen.getAllByRole('note').length).toBe(1)
    expect(screen.getByRole('note').textContent).toContain('中间人攻击')
  })
})
