import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import AuthEntry from './AuthEntry.js'
import { ACCOUNT, mountPage, NOT_FOUND, stubJsonFetch } from './harness.js'

/*
 * Sign-up tests (specs/website R14; specs/account E1, E2): the success round
 * trip into the account center and the form's error states.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

function fillSignUp(email: string, displayName: string, password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('显示名'), { target: { value: displayName } })
  fireEvent.change(screen.getByLabelText('口令'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('确认口令'), { target: { value: confirm } })
}

describe('sign-up', () => {
  it('注册成功 → setAccount 生效（页头换成头像）并跳 /account，请求体带 displayName', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/auth/sign-up' ? { status: 201, body: ACCOUNT } : NOT_FOUND))
    localStorage.setItem('infinia.site.lang', 'zh')
    window.history.replaceState(null, '', '/auth/sign-up')
    render(<App bootstrap={{ config: DEFAULT_SITE_CONFIG, account: null }} />)
    await screen.findByLabelText('邮箱')
    fillSignUp('me@example.com', 'Me', 'correct horse', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await screen.findByRole('link', { name: '账号' })
    expect(window.location.pathname).toBe('/account')
    expect(fetchMock.mock.calls).toHaveLength(1)
    const init = fetchMock.mock.calls[0]?.[1] ?? {}
    expect(JSON.parse(String(init.body))).toEqual({ email: 'me@example.com', password: 'correct horse', displayName: 'Me' })
  })

  it('显示名留空 → 请求体不带 displayName，成功后跳 /account', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/auth/sign-up' ? { status: 201, body: ACCOUNT } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: '/auth/sign-up' })
    fillSignUp('me@example.com', '', 'correct horse', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
    const init = fetchMock.mock.calls[0]?.[1] ?? {}
    expect(JSON.parse(String(init.body))).toEqual({ email: 'me@example.com', password: 'correct horse' })
  })

  it('EMAIL_CONFLICT → 提示条', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/sign-up' ? { status: 409, body: { error: { code: 'EMAIL_CONFLICT', message: 'taken' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/sign-up' })
    fillSignUp('me@example.com', 'Me', 'correct horse', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    const alert = await screen.findByText('该邮箱已注册，请直接登录。')
    expect(alert.closest('[data-part="form-alert"]')).not.toBeNull()
  })

  it('两次口令不一致 → 确认字段下错误且不发请求', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/sign-up' })
    fillSignUp('me@example.com', 'Me', 'correct horse', 'wrong horse')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    const confirm = screen.getByLabelText('确认口令')
    const alert = screen.getByText('两次输入的口令不一致')
    expect(confirm.closest('div')?.contains(alert)).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('邮箱不合法 → 字段下错误且不发请求', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/sign-up' })
    fillSignUp('not-an-email', 'Me', 'correct horse', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '注册' }))
    expect(screen.getByText('邮箱格式不正确')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
