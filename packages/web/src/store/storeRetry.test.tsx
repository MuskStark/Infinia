/*
 * The store reads under the app's real query defaults (card R10, found in the
 * store walkthrough): `App.tsx` uses a plain `new QueryClient()`, whose
 * failing queries retry three times with growing waits — about seven seconds
 * before the first error state. A cloud that is not configured answers at
 * once and permanently, and that state is the first screen of the store, so
 * the actionable message must not wait those retries out. The measured
 * delay before this file was 7.2 s of skeleton cards.
 */
import { cleanup, waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { jsonResponse } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { renderStorePage, storeHandler } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

describe('store reads under the app query defaults', () => {
  it('a permanent 422 shows the unconfigured state after one quick retry, not three slow ones', async () => {
    let catalogReads = 0
    const handler = storeHandler({ catalog: [], installed: [], updates: [] }, (request) => {
      const { method } = request
      const { pathname } = request.url
      const unconfigured = { error: { code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED', message: 'cloud origin not configured' } }
      if (method === 'GET' && pathname === '/api/v1/store/catalog') {
        catalogReads += 1
        return jsonResponse(422, unconfigured)
      }
      if (method === 'POST' && pathname === '/api/v1/store/check') return jsonResponse(422, unconfigured)
      return undefined
    })
    // The app's own client: no retry overrides anywhere.
    const harness = await renderStorePage({ handler, queryClient: new QueryClient() })

    // One retry half a second later is the whole budget; the default policy
    // needs about seven seconds and cannot meet this bound.
    await waitFor(
      () => {
        expect(document.querySelector('[data-part="store-unavailable"]')).not.toBeNull()
      },
      { timeout: 2_000 },
    )
    expect(catalogReads).toBe(2)
    harness.unmount()
  })
})
