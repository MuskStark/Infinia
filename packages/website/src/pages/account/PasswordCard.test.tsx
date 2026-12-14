import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import { PasswordCard } from './PasswordCard.js'
import { errorResponse, jsonResponse, stubFetch, withSite } from './test-utils.js'

/*
 * The password card (specs/website R20): client-side length check, the two
 * error codes landing under their own fields, and the success path clearing
 * both inputs with a notice on top of the card.
 */

const URL = '/api/v1/auth/password'

function mount(answer: (init: RequestInit | undefined) => Response) {
  stubFetch((url, init) => {
    if (url === URL && init?.method === 'POST') return answer(init)
    throw new Error(`unexpected ${url}`)
  })
  withSite(<PasswordCard />, { bootstrap: { config: DEFAULT_SITE_CONFIG, account: null } })
}

function fill(field: string, value: string): void {
  fireEvent.change(screen.getByLabelText(field), { target: { value } })
}

function submit(): void {
  fireEvent.click(screen.getByRole('button', { name: '修改口令' }))
}

function fieldOf(label: string): HTMLElement {
  const control = screen.getByLabelText(label)
  const field = control.closest('div')
  if (field === null) throw new Error(`no field wrapper for ${label}`)
  return field
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('修改口令卡', () => {
  it('新口令过短：不调接口，字段下报错', async () => {
    let calls = 0
    mount(() => {
      calls += 1
      return jsonResponse(null, 204)
    })
    fill('当前口令', 'current pass')
    fill('新口令', 'short')
    submit()
    expect(calls).toBe(0)
    expect(within(fieldOf('新口令')).getByRole('alert').textContent).toContain('新口令')
  })

  it('INVALID_CREDENTIALS 落在当前口令字段下', async () => {
    mount(() => errorResponse('INVALID_CREDENTIALS', 400))
    fill('当前口令', 'wrong pass')
    fill('新口令', 'a better pass')
    submit()
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
    expect(within(fieldOf('当前口令')).getByRole('alert').textContent).toBe('邮箱或口令不正确。')
    expect(within(fieldOf('新口令')).queryByRole('alert')).toBeNull()
  })

  it('INVALID_PASSWORD 落在新口令字段下', async () => {
    mount(() => errorResponse('INVALID_PASSWORD', 400))
    fill('当前口令', 'current pass')
    fill('新口令', 'me@example.com')
    submit()
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1))
    expect(within(fieldOf('新口令')).getByRole('alert').textContent).toBe('新口令不能与邮箱相同，且需 8–128 个字符。')
    expect(within(fieldOf('当前口令')).queryByRole('alert')).toBeNull()
  })

  it('成功后顶部出现成功提示，两个输入框清空', async () => {
    let calls = 0
    let body: unknown
    mount((init) => {
      calls += 1
      body = JSON.parse(String(init?.body))
      return new Response(null, { status: 204 })
    })
    fill('当前口令', 'current pass')
    fill('新口令', 'a better pass')
    submit()
    await waitFor(() => expect(calls).toBe(1))
    expect(body).toEqual({ currentPassword: 'current pass', newPassword: 'a better pass' })
    expect(await screen.findByText('口令已修改，其他设备的登录已退出。')).toBeTruthy()
    expect((screen.getByLabelText('当前口令') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('新口令') as HTMLInputElement).value).toBe('')
  })
})
