import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AuthEntry from './AuthEntry.js'
import { mountPage, NOT_FOUND, stubJsonFetch } from './harness.js'

/*
 * Reset-password tests (specs/website R14, R13's link shape): the incomplete
 * link card, the success round trip and the INVALID_TOKEN error.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

function fillNewPassword(password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText('口令'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('确认口令'), { target: { value: confirm } })
}

describe('reset password', () => {
  it('缺令牌 → 「链接不完整」的说明卡，不调接口', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/reset' })
    const notice = screen.getByText('链接不完整。')
    expect(notice.closest('[data-part="auth-notice"]')).not.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('提交成功 → 「已重置口令」说明卡与回登录按钮，请求体为 {token, password}', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/auth/reset/confirm' ? { status: 204, body: null } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: '/auth/reset?token=evt_abc' })
    fillNewPassword('a fresh pass', 'a fresh pass')
    fireEvent.click(screen.getByRole('button', { name: '重置口令' }))
    const notice = await screen.findByText('已重置口令。')
    expect(notice.closest('[data-part="auth-notice"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: '去登录' }).getAttribute('href')).toBe('/auth/sign-in')
    expect(fetchMock.mock.calls).toHaveLength(1)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/auth/reset/confirm')
    const init = call?.[1] ?? {}
    expect(JSON.parse(String(init.body))).toEqual({ token: 'evt_abc', password: 'a fresh pass' })
  })

  it('INVALID_TOKEN → 提示条', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/reset/confirm' ? { status: 400, body: { error: { code: 'INVALID_TOKEN', message: 'bad token' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/reset?token=evt_expired' })
    fillNewPassword('a fresh pass', 'a fresh pass')
    fireEvent.click(screen.getByRole('button', { name: '重置口令' }))
    const alert = await screen.findByText('链接无效或已过期，请重新发起。')
    expect(alert.closest('[data-part="form-alert"]')).not.toBeNull()
  })

  it('两次口令不一致 → 字段下错误且不调接口', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/reset?token=evt_abc' })
    fillNewPassword('a fresh pass', 'other pass')
    fireEvent.click(screen.getByRole('button', { name: '重置口令' }))
    const confirm = screen.getByLabelText('确认口令')
    expect(confirm.closest('div')?.contains(screen.getByText('两次输入的口令不一致'))).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
