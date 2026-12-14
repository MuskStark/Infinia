/*
 * StoreConfigDialog acceptance (card R10.23, specs/web R136, E254): the gear
 * opens the dialog over the shared fields; 取消 closes without a request;
 * 保存 sends only the changed fields, then one POST /store/refresh, then
 * closes; an unchanged draft closes without any request; a 400 refusal keeps
 * the dialog open with the error under the field.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { StoreConfig } from '@infinia/v2-protocol'
import { jsonResponse } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { renderStorePage, storeHandler, DEFAULT_CONFIG } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const REFRESHED = { fetchedAt: '2026-12-01T08:00:00.000Z', stale: false }



async function openConfigDialog(config: StoreConfig = DEFAULT_CONFIG): Promise<Awaited<ReturnType<typeof renderStorePage>>> {
  const harness = await renderStorePage({
    handler: storeHandler({ catalog: [], installed: [], updates: [], config }, (request) => {
      const { method } = request
      const { pathname } = request.url
      if (method === 'POST' && pathname === '/api/v1/store/refresh') return jsonResponse(200, REFRESHED)
      if (method === 'PATCH' && pathname === '/api/v1/store/config') {
        const body = JSON.parse(request.bodyText ?? '{}') as Partial<StoreConfig>
        return jsonResponse(200, { ...config, ...body })
      }
      return undefined
    }),
  })
  await screen.findByRole('heading', { name: '插件' })
  fireEvent.click(document.querySelector('[data-part="store-config"]')!)
  expect(await screen.findByRole('dialog')).toBeTruthy()
  return harness
}

describe('StoreConfigDialog E254 — 商店设置对话框', () => {
  it('opens with the three fields; 取消 closes without a request', async () => {
    const harness = await openConfigDialog()
    const dialog = screen.getByRole('dialog')
    expect(document.querySelector('[data-part="store-config-dialog"]')).not.toBeNull()
    expect(document.querySelector('[data-part="store-config-title"]')?.textContent).toBe('商店设置')
    // The shared fields: server address, private-address switch, folded keys.
    expect(within(dialog).getByLabelText('服务器地址')).toBeTruthy()
    expect(within(dialog).getByLabelText('允许连接内网地址').getAttribute('aria-checked')).toBe('false')
    expect(within(dialog).getByRole('button', { name: '商店公钥 展开' })).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    const mutatings = harness.requests.filter(
      (request) => request.method === 'PATCH' || request.url.pathname === '/api/v1/store/refresh',
    )
    expect(mutatings).toHaveLength(0)
  })

  it('saves the changed switch, fires one refresh and closes', async () => {
    const harness = await openConfigDialog()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByLabelText('允许连接内网地址'))
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      const patches = harness.requests.filter((request) => request.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? '{}')).toEqual({ allowPrivate: true })
    })
    // R136: the saved config triggers exactly one refresh, then the dialog closes.
    await waitFor(() => {
      const refreshes = harness.requests.filter((request) => request.url.pathname === '/api/v1/store/refresh')
      expect(refreshes).toHaveLength(1)
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    // The catalog re-reads after the config changed.
    await waitFor(() => {
      const catalogs = harness.requests.filter(
        (request) => request.method === 'GET' && request.url.pathname === '/api/v1/store/catalog',
      )
      expect(catalogs.length).toBeGreaterThan(0)
    })
  })

  it('closes without a PATCH or refresh when the draft is unchanged', async () => {
    const harness = await openConfigDialog()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(harness.requests.filter((request) => request.method === 'PATCH')).toHaveLength(0)
    expect(harness.requests.filter((request) => request.url.pathname === '/api/v1/store/refresh')).toHaveLength(0)
  })

  it('stays open on a 400 refusal and shows the error under the field', async () => {
    const harness = await renderStorePage({
      handler: storeHandler({ catalog: [], installed: [], updates: [] }, (request) => {
        const { method } = request
        const { pathname } = request.url
        if (method === 'PATCH' && pathname === '/api/v1/store/config') {
          return jsonResponse(400, {
            error: { code: 'INVALID_BODY', message: 'body/url must match "refine"', details: { path: 'url' } },
          })
        }
        return undefined
      }),
    })
    await screen.findByRole('heading', { name: '插件' })
    fireEvent.click(document.querySelector('[data-part="store-config"]')!)
    const dialog = await screen.findByRole('dialog')
    // Change the address so the patch is non-empty, then save.
    fireEvent.change(within(dialog).getByLabelText('服务器地址'), { target: { value: 'nope' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    const error = await waitFor(() => {
      const line = document.querySelector('[data-part="store-config-error-url"]')
      expect(line).not.toBeNull()
      return line!
    })
    expect(error.getAttribute('role')).toBe('alert')
    expect(error.textContent).toBe('请输入形如 https://example.com 的地址，不带路径。')
    // The dialog stays open; the server's English message never shows.
    expect(screen.queryByRole('dialog')).not.toBeNull()
    expect(document.body.textContent).not.toContain('must match')
    void harness
  })
})
