import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AuthEntry from './AuthEntry.js'
import { mountPage, NOT_FOUND, stubJsonFetch } from './harness.js'

/*
 * Forgot-password tests (specs/website E9, R14): the 202 notice card and the
 * rate-limit error.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('E9 forgot password', () => {
  it('E9 提交邮箱 → POST reset/request 正文 {email}，202 后表单换成说明卡', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/auth/reset/request' ? { status: 202, body: {} } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: '/auth/forgot' })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'a@b.co' } })
    fireEvent.click(screen.getByRole('button', { name: '发送重置邮件' }))
    const notice = await screen.findByText('如果该邮箱已注册，我们已发出重置邮件。')
    expect(notice.closest('[data-part="auth-notice"]')).not.toBeNull()
    expect(screen.queryByRole('button', { name: '发送重置邮件' })).toBeNull()
    expect(fetchMock.mock.calls).toHaveLength(1)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/auth/reset/request')
    const init = call?.[1] ?? {}
    expect(JSON.parse(String(init.body))).toEqual({ email: 'a@b.co' })
    expect((init.headers as Record<string, string>)['X-Infinia-Request']).toBe('1')
  })

  it('E9 429 RATE_LIMITED → 提示条，表单仍在', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/reset/request' ? { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'slow down' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/forgot' })
    fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: 'a@b.co' } })
    fireEvent.click(screen.getByRole('button', { name: '发送重置邮件' }))
    const alert = await screen.findByText('尝试次数过多，请稍后再试。')
    expect(alert.closest('[data-part="form-alert"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: '发送重置邮件' })).toBeTruthy()
  })

  it('邮箱为空提交 → 字段下错误且不调接口', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/forgot' })
    fireEvent.click(screen.getByRole('button', { name: '发送重置邮件' }))
    expect(screen.getByText('请输入邮箱')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
