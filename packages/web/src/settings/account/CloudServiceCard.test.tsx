/*
 * 「云服务」card (specs/web R134, card R10.24): the save flow through the
 * shared `useSaveStoreConfig` — a successful save PATCHes the changed
 * fields, toasts and refreshes the fields' base; saving an unchanged draft
 * sends nothing at all.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ToastHost } from '@infinia/v2-ui'
import type { StoreConfig } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import { initI18n } from '../../i18n/index.js'
import { CloudServiceCard } from './CloudServiceCard.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const CONFIG: StoreConfig = { url: '', storeKey: '', allowPrivate: false }
const SAVED: StoreConfig = { url: 'https://cloud.example', storeKey: '', allowPrivate: false }

function renderCard(config: StoreConfig | null, handler: FetchHandler): { requests: RecordedRequest[] } {
  const { api, requests } = createFakeApi(handler)
  render(
    <ToastHost labels={{ close: '关闭' }}>
      <ApiProvider api={api}>
        <CloudServiceCard config={config} />
      </ApiProvider>
    </ToastHost>,
  )
  return { requests }
}


/** Waits for one `data-part` element (the package has no jest-dom). */
async function part(selector: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector)
    if (element === null) throw new Error(`waiting for ${selector}`)
    return element
  })
}

describe('CloudServiceCard (card R10.24)', () => {
  it('saves a changed field through PATCH, toasts, and refreshes the fields', async () => {
    const { requests } = renderCard(CONFIG, (request) => {
      if (request.method === 'PATCH' && request.url.pathname === '/api/v1/store/config') {
        return jsonResponse(200, SAVED)
      }
      return jsonResponse(500, {})
    })
    const url = await part('[data-part="store-config-url"]')
    fireEvent.change(url, { target: { value: SAVED.url } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('商店设置已保存')).toBeTruthy()
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/store/config')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]!.bodyText ?? 'null')).toEqual({ url: SAVED.url })
    })
    // The fields' base refreshed to the saved configuration — changing it
    // back diffs against the fresh base, not the stale one.
    expect((document.querySelector('[data-part="store-config-url"]') as HTMLInputElement).value).toBe(SAVED.url)
  })

  it('sends nothing when the draft matches the saved configuration', async () => {
    const { requests } = renderCard(CONFIG, () => jsonResponse(500, {}))
    await part('[data-part="store-config-url"]')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    })
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
    expect(screen.queryByText('商店设置已保存')).toBeNull()
  })

  it('keeps the fields disabled while no configuration has loaded', async () => {
    renderCard(null, () => jsonResponse(500, {}))
    const url = await part('[data-part="store-config-url"]')
    expect((url as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
