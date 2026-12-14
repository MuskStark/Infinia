/*
 * The unconfigured-cloud first screen (card R10, specs/web R130): when the
 * catalog answers 422 UNPROCESSABLE_CLOUD_UNCONFIGURED the grid area shows
 * the actionable store-unavailable state — the sentence plus a primary
 * 「打开商店设置」button that opens the R136 dialog — not a bare retry line.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { jsonResponse } from '../test/chatHarness.js'
import { initI18n } from '../i18n/index.js'
import { renderStorePage, storeHandler } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

function unconfiguredHandler() {
  return storeHandler({ catalog: [], installed: [], updates: [] }, (request) => {
    const { method } = request
    const { pathname } = request.url
    if (method === 'GET' && pathname === '/api/v1/store/catalog') {
      return jsonResponse(422, {
        error: { code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED', message: 'cloud origin not configured' },
      })
    }
    if (method === 'POST' && pathname === '/api/v1/store/check') {
      return jsonResponse(422, {
        error: { code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED', message: 'cloud origin not configured' },
      })
    }
    return undefined
  })
}

describe('store-unavailable (card R10, 云未配置)', () => {
  it('shows the actionable empty state instead of a bare retry line', async () => {
    const harness = await renderStorePage({ handler: unconfiguredHandler() })
    const state = await waitFor(() => {
      const element = document.querySelector('[data-part="store-unavailable"]')
      expect(element).not.toBeNull()
      return element!
    })
    expect(state.textContent).toContain('还没有连接到插件商店。')
    // No grid, no skeletons, and no server English message anywhere.
    expect(document.querySelector('[data-part="store-grid"]')).toBeNull()
    expect(document.querySelector('[data-part="store-skeleton"]')).toBeNull()
    expect(document.body.textContent).not.toContain('not configured')
    // The empty state never mounts a bare retry line.
    expect(document.querySelector('[data-part="store-retry"]')).toBeNull()
    void harness
  })

  it('opens the store settings dialog from the primary button', async () => {
    const harness = await renderStorePage({ handler: unconfiguredHandler() })
    const button = await screen.findByRole('button', { name: '打开商店设置' })
    // The primary action reads as primary: the accent ground, not a border.
    expect(button.className).toContain('bg-[color:var(--accent)]')
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog')
    expect(document.querySelector('[data-part="store-config-dialog"]')).not.toBeNull()
    expect(document.querySelector('[data-part="store-config-title"]')?.textContent).toBe('商店设置')
    // The config read for the draft went out.
    await waitFor(() => {
      expect(
        harness.requests.filter((request) => request.method === 'GET' && request.url.pathname === '/api/v1/store/config'),
      ).toHaveLength(1)
    })
  })
})
