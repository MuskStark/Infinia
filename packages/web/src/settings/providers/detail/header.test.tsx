/*
 * Provider detail header (specs/web R50/R51 + the U3 revision R76, card
 * C3/U3): tests adapted from Cherry Studio ProviderHeader.test.tsx /
 * useProviderEnable.test.tsx (AGPL-3.0) against the Infinia page — the 启用
 * switch PATCH bodies and dimmed body, the static localized heading, the
 * disabled collapse icon and the removal of the avatar / rename field /
 * website link / header menu (renaming lives in the editor drawer, removal
 * in the list rows' menus).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initDetailI18n, providerPatches, renderDetail } from './harness.js'

beforeAll(async () => {
  await initDetailI18n()
})

afterEach(cleanup)

/** The switch reflects `enabled` (absent = enabled) as aria-checked. */
const enableSwitch = (): HTMLElement => screen.getByRole('switch', { name: '启用' })

describe('ProviderDetail header (specs/web R50/R51, R76 card U3)', () => {
  it('an absent enabled field renders the switch checked (R50, C1 R47 口径)', async () => {
    renderDetail()
    await screen.findByText('API 密钥已保存，请点击第一个模型以完成配置。')
    expect(enableSwitch().getAttribute('aria-checked')).toBe('true')
  })

  it('toggling 启用 off PATCHes exactly {enabled:false}, dims the body and shows the muted note (E84)', async () => {
    const { requests } = renderDetail()
    await screen.findByText('API 密钥已保存，请点击第一个模型以完成配置。')
    fireEvent.click(enableSwitch())
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({ enabled: false })
    // The one-line muted note explains the consequence; the body below the
    // header is dimmed and non-interactive.
    expect(screen.getByText('已停用的提供商不会出现在模型选择器中。')).toBeTruthy()
    const body = document.querySelector('[data-part="provider-body"]') as HTMLElement
    expect(body.className).toContain('opacity-')
    expect(body.className).toContain('pointer-events-none')
    expect(enableSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('toggling back on PATCHes exactly {enabled:true} and restores the body (E84)', async () => {
    const { requests } = renderDetail({ enabled: false })
    await screen.findByText('已停用的提供商不会出现在模型选择器中。')
    fireEvent.click(enableSwitch())
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({ enabled: true })
    await waitFor(() => expect(screen.queryByText('已停用的提供商不会出现在模型选择器中。')).toBeNull())
    const body = document.querySelector('[data-part="provider-body"]') as HTMLElement
    expect(body.className).not.toContain('pointer-events-none')
  })

  it('a failed enable PATCH rolls the switch back and only toasts (R50)', async () => {
    const { requests } = renderDetail({}, { patchStatus: 500 })
    await screen.findByText('API 密钥已保存，请点击第一个模型以完成配置。')
    fireEvent.click(enableSwitch())
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    // The optimistic flip is rolled back; the failure surfaces as a toast.
    await waitFor(() => expect(enableSwitch().getAttribute('aria-checked')).toBe('true'))
    expect(await screen.findByText('保存失败，请重试。')).toBeTruthy()
  })

  it('the header is the static display name with a disabled collapse icon (E164/R76)', async () => {
    renderDetail()
    // The stored name 'DeepSeek' differs from the registry name, so the
    // stored name shows; the collapse affordance renders disabled (not wired).
    expect(await screen.findByRole('heading', { name: 'DeepSeek' })).toBeTruthy()
    const collapse = screen.getByRole('button', { name: '收起' }) as HTMLButtonElement
    expect(collapse.disabled).toBe(true)
    // The R50 header parts that R76 removed are gone.
    expect(screen.queryByLabelText('名称')).toBeNull()
    expect(document.querySelector('[data-part="provider-avatar"]')).toBeNull()
    expect(screen.queryByRole('link', { name: '官方网站' })).toBeNull()
    expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull()
    expect(screen.queryByText('启用')).toBeNull()
    // The type/key subtitle line under the header is gone too.
    expect(screen.queryByText(/OpenAI 兼容/)).toBeNull()
  })

  it('a preset instance whose stored name is the registry default shows the localized label (E164/R76)', async () => {
    renderDetail({ name: 'deepseek' })
    expect(await screen.findByRole('heading', { name: '深度求索' })).toBeTruthy()
  })

  it('a renamed preset instance keeps its stored name, custom providers keep theirs (E164/R76)', async () => {
    renderDetail({ name: 'My DS', presetId: null })
    expect(await screen.findByRole('heading', { name: 'My DS' })).toBeTruthy()
  })

  it('the header renders before the key row, which precedes the api-host field (R76/R78 order)', async () => {
    renderDetail()
    await screen.findByText('Model A')
    const detail = document.querySelector('[data-part="provider-detail"]') as HTMLElement
    const header = detail.querySelector('[data-part="provider-header"]') as Element
    const keyField = detail.querySelector('[data-part="provider-key-field"]') as Element
    const host = detail.querySelector('[data-part="provider-api-host"]') as Element
    expect(header.compareDocumentPosition(keyField) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(keyField.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelectorAll('[data-part="provider-header"]')).toHaveLength(1)
  })

  it('the synced model list still renders under the dimmed body (R51 reads unchanged)', async () => {
    renderDetail({ enabled: false })
    await screen.findByText('Model A')
    expect(screen.getByText('Model B')).toBeTruthy()
  })
})
