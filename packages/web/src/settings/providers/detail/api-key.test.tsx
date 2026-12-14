/*
 * Provider key row upgrades (specs/web R59, card C4): tests adapted from the
 * subset of Cherry Studio ApiKey.test.tsx (AGPL-3.0) that survives the
 * single-key, write-only-key rewrite — the row's status chip states, the
 * preset 获取密钥 link, the 保存/更换 button label flip, and the inline
 * failure error that keeps the draft (R17/R34's toast-only failure is
 * superseded). The never-renders-the-stored-key guard stays from E23/E54.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initDetailI18n, providerPatches, renderDetail } from './harness.js'

beforeAll(async () => {
  await initDetailI18n()
})

afterEach(cleanup)

const keyField = (): HTMLInputElement => screen.getByLabelText('密钥') as HTMLInputElement
const statusChip = (): HTMLElement => document.querySelector('[data-part="provider-key-status"]') as HTMLElement

describe('ProviderDetail key row (specs/web R59 + R77 card U3)', () => {
  it('the eye renders always — disabled without a draft, enabled with one (E165, R77 card U3; the R59 chip is gone)', async () => {
    renderDetail()
    const field = await screen.findByLabelText('密钥')
    // No chip anymore (R77): the status chip left the label row.
    expect(document.querySelector('[data-part="provider-key-status"]')).toBeNull()
    // The eye is present but disabled while the draft is empty.
    const eye = screen.getByRole('button', { name: '显示密钥' }) as HTMLButtonElement
    expect(eye.disabled).toBe(true)
    // Typing a draft enables the eye; toggling reveals, toggling again masks.
    fireEvent.change(field, { target: { value: 'sk-draft' } })
    const liveEye = screen.getByRole('button', { name: '显示密钥' }) as HTMLButtonElement
    expect(liveEye.disabled).toBe(false)
    fireEvent.click(liveEye)
    expect((screen.getByLabelText('密钥') as HTMLInputElement).type).toBe('text')
    fireEvent.click(screen.getByRole('button', { name: '隐藏密钥' }))
    expect((screen.getByLabelText('密钥') as HTMLInputElement).type).toBe('password')
  })

  it('the pencil focuses the key field (E165, R77 card U3)', async () => {
    renderDetail()
    await screen.findByLabelText('密钥')
    const pencil = screen.getByRole('button', { name: '编辑密钥' })
    expect(pencil).toBeTruthy()
    // jsdom focus still moves — clicking the pencil lands focus on the field.
    fireEvent.click(pencil)
    expect(document.activeElement).toBe(screen.getByLabelText('密钥'))
  })

  it('a preset provider with website.apiKey renders the 获取密钥 link; a custom one does not (E102)', async () => {
    renderDetail()
    const link = await screen.findByRole('link', { name: '获取密钥' })
    expect(link.getAttribute('href')).toBe('https://platform.deepseek.com/api_keys')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(document.querySelector('[data-part="provider-key-link"]')).toBeTruthy()
    cleanup()

    renderDetail({ presetId: null })
    await screen.findByLabelText('密钥')
    expect(screen.queryByRole('link', { name: '获取密钥' })).toBeNull()
  })

  it('without a stored key the primary button reads 保存 and PATCHes exactly {apiKey} (E103; the chip flip left with the chip, R77)', async () => {
    const { requests } = renderDetail({ hasApiKey: false })
    await screen.findByLabelText('密钥')
    fireEvent.change(keyField(), { target: { value: 'sk-first' } })
    const save = screen.getByRole('button', { name: '保存' })
    expect(save.className).toContain('whitespace-nowrap')
    fireEvent.click(save)
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({ apiKey: 'sk-first' })
    // Success: the draft clears and the toast confirms (R34; the status chip
    // the old assertion flipped is gone with R77).
    expect(await screen.findByText('密钥已更新')).toBeTruthy()
    await waitFor(() => expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe(''))
  })

  it('with a stored key the button still reads 更换 (R34 unchanged)', async () => {
    renderDetail()
    await screen.findByLabelText('密钥')
    fireEvent.change(keyField(), { target: { value: 'sk-new' } })
    expect(screen.getByRole('button', { name: '更换' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
  })

  it('a failed PATCH renders the inline error and keeps the draft — no toast (E104, supersedes R17/R34 failure)', async () => {
    const { requests } = renderDetail({}, { patchStatus: 500 })
    await screen.findByLabelText('密钥')
    fireEvent.change(keyField(), { target: { value: 'sk-new' } })
    fireEvent.click(screen.getByRole('button', { name: '更换' }))
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    // The inline red line carries the failure copy.
    const error = await screen.findByText('密钥更换失败，请重试。')
    expect(error.getAttribute('data-part')).toBe('provider-key-error')
    // The draft survives so the user can retry after fixing the cause.
    expect((screen.getByLabelText('密钥') as HTMLInputElement).value).toBe('sk-new')
    // The failure no longer rides a toast (the toast viewport stays empty).
    expect(document.querySelector('[data-toast-viewport]')?.childElementCount ?? 0).toBe(0)
  })

  it('the stored key never renders anywhere in the DOM (E23/E54 guards; the eye stays but disabled, R77)', async () => {
    renderDetail()
    await screen.findByLabelText('密钥')
    // No draft → the eye is disabled, the replace button absent, the
    // saved-state placeholder only — the stored value never renders.
    expect((screen.getByRole('button', { name: '显示密钥' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: '更换' })).toBeNull()
    expect(keyField().placeholder).toBe('已保存（输入可更换）')
    expect(document.body.textContent).not.toContain('sk-super-secret-1234')
  })
})
