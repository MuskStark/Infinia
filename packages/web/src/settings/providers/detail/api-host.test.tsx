/*
 * Provider API host field (specs/web R52, card C3): tests adapted from the
 * subset of Cherry Studio ApiHost.test.tsx / useProviderEndpointActions
 * validation (AGPL-3.0) that survives the single-host rewrite — commit on
 * blur/Enter only when changed, inline invalid-URL error without a PATCH,
 * reset-to-preset visibility + body, copy feedback, docs link.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initDetailI18n, providerPatches, renderDetail } from './harness.js'

beforeAll(async () => {
  await initDetailI18n()
})

afterEach(cleanup)

const hostField = (): HTMLInputElement => screen.getByLabelText('API 地址') as HTMLInputElement

describe('ProviderDetail API host (specs/web R52)', () => {
  it('commits a changed host on blur with exactly {baseUrl}; unchanged and empty blurs send nothing (E86)', async () => {
    const { requests } = renderDetail()
    await screen.findByLabelText('API 地址')
    fireEvent.change(hostField(), { target: { value: 'https://api2.example.com' } })
    fireEvent.blur(hostField())
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({
      baseUrl: 'https://api2.example.com',
    })
    // A blur without a change is a no-op (the just-persisted value counts).
    fireEvent.blur(hostField())
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    // An empty draft reverts to the stored value without a request.
    fireEvent.change(hostField(), { target: { value: '  ' } })
    fireEvent.blur(hostField())
    expect(providerPatches(requests)).toHaveLength(1)
    expect(hostField().value).toBe('https://api2.example.com')
  })

  it('Enter commits the changed host without blurring (E86)', async () => {
    const { requests } = renderDetail()
    await screen.findByLabelText('API 地址')
    fireEvent.change(hostField(), { target: { value: 'https://api3.example.com' } })
    fireEvent.keyDown(hostField(), { key: 'Enter' })
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({
      baseUrl: 'https://api3.example.com',
    })
  })

  it('an invalid host shows the inline error and sends no PATCH, draft intact (E87)', async () => {
    const { requests } = renderDetail()
    await screen.findByLabelText('API 地址')
    fireEvent.change(hostField(), { target: { value: 'ftp://example.com' } })
    fireEvent.blur(hostField())
    expect(screen.getByText('地址必须以 http(s):// 开头')).toBeTruthy()
    expect(providerPatches(requests)).toHaveLength(0)
    expect(hostField().value).toBe('ftp://example.com')
  })

  it('reset-to-preset PATCHes the preset default, syncs the draft and disappears (E88)', async () => {
    const { requests } = renderDetail()
    await screen.findByLabelText('API 地址')
    const reset = screen.getByRole('button', { name: '重置为预设地址' })
    fireEvent.click(reset)
    await waitFor(() => expect(providerPatches(requests)).toHaveLength(1))
    expect(JSON.parse(providerPatches(requests)[0]?.bodyText ?? '')).toEqual({
      baseUrl: 'https://api.deepseek.com',
    })
    expect(hostField().value).toBe('https://api.deepseek.com')
    // Equal to the preset default now → the affordance is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: '重置为预设地址' })).toBeNull())
  })

  it('reset-to-preset is hidden when the host equals the preset default or the provider is custom (E88)', async () => {
    renderDetail({ baseUrl: 'https://api.deepseek.com' })
    await screen.findByLabelText('API 地址')
    expect(screen.queryByRole('button', { name: '重置为预设地址' })).toBeNull()
    cleanup()
    renderDetail({ presetId: null })
    await screen.findByLabelText('API 地址')
    expect(screen.queryByRole('button', { name: '重置为预设地址' })).toBeNull()
  })

  it('copy sends the trimmed host through the platform and shows the copied check (E89)', async () => {
    const { platform } = renderDetail()
    await screen.findByLabelText('API 地址')
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => expect(platform.copyText).toHaveBeenCalledWith('https://api.deepseek.com/v1'))
    expect(document.querySelector('[data-part="provider-host-copied"]')).toBeTruthy()
  })

  it('no copy button while the field is empty', async () => {
    renderDetail({ baseUrl: undefined })
    await screen.findByLabelText('API 地址')
    expect(screen.queryByRole('button', { name: '复制' })).toBeNull()
  })

  it('the label row carries 添加地址 and no docs link (E166, R78 card U3)', async () => {
    renderDetail()
    const add = await screen.findByRole('button', { name: '添加地址' })
    expect(add.getAttribute('data-part')).toBe('provider-host-add')
    // The R78 revision removed the docs link icon from the row.
    expect(screen.queryByRole('link', { name: '接口文档' })).toBeNull()
    cleanup()
    renderDetail({ presetId: null })
    await screen.findByLabelText('API 地址')
    expect(screen.getByRole('button', { name: '添加地址' })).toBeTruthy()
  })

  it('isHttpBaseUrl accepts http(s) only (ported validateApiHost subset)', async () => {
    const { isHttpBaseUrl } = await import('./api-host.js')
    expect(isHttpBaseUrl('https://api.example.com/v1')).toBe(true)
    expect(isHttpBaseUrl('http://127.0.0.1:9200')).toBe(true)
    expect(isHttpBaseUrl('ftp://example.com')).toBe(false)
    expect(isHttpBaseUrl('api.example.com')).toBe(false)
    expect(isHttpBaseUrl('not a url')).toBe(false)
    expect(isHttpBaseUrl('')).toBe(true)
    expect(isHttpBaseUrl('   ')).toBe(true)
  })
})
