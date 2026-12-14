/*
 * store.changed acceptance (card R10.22, specs/store R14): an install /
 * update / uninstall announced on the global stream re-reads the catalog,
 * the ledger and the update check without a page reload. The test feeds the
 * page a fake event pump (options.connect) and counts the reads.
 */
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../i18n/index.js'
import { createEventPump } from '../test/chatHarness.js'
import { makeEntry, renderStorePage, storeHandler } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const TS = '2026-12-01T08:00:00.000Z'

function changedEvent(kind: 'installed' | 'updated' | 'uninstalled', seq: number): Event {
  return {
    seq,
    ts: TS,
    sessionId: '',
    turnId: null,
    type: 'store.changed',
    payload: { kind, packageId: 'app.infinia.a', version: kind === 'uninstalled' ? null : '1.4.2' },
  }
}

describe('store.changed (specs/store R14)', () => {
  it('re-reads the catalog, the ledger and the update check when the event lands', async () => {
    const pump = createEventPump()
    const harness = await renderStorePage({
      connect: pump.connect,
      handler: storeHandler({ catalog: [makeEntry({ id: 'app.infinia.a', name: '表格大师' })], installed: [], updates: [] }),
    })
    await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')

    const readsOf = (pathname: string) =>
      harness.requests.filter((request) => request.url.pathname === pathname)
    const catalogsBefore = readsOf('/api/v1/store/catalog').length
    const installedBefore = readsOf('/api/v1/store/installed').length
    const checksBefore = readsOf('/api/v1/store/check').length
    expect(catalogsBefore).toBeGreaterThan(0)

    pump.emit(changedEvent('installed', 1))
    await waitFor(() => {
      expect(readsOf('/api/v1/store/catalog').length).toBeGreaterThan(catalogsBefore)
    })
    await waitFor(() => {
      expect(readsOf('/api/v1/store/installed').length).toBeGreaterThan(installedBefore)
      expect(readsOf('/api/v1/store/check').length).toBeGreaterThan(checksBefore)
    })

    // The page stays alive for further events (the tap never unsubscribes).
    pump.emit(changedEvent('uninstalled', 2))
    await waitFor(() => {
      expect(readsOf('/api/v1/store/catalog').length).toBeGreaterThan(catalogsBefore + 1)
    })
  })

  it('ignores unrelated global events', async () => {
    const pump = createEventPump()
    const harness = await renderStorePage({
      connect: pump.connect,
      handler: storeHandler({ catalog: [makeEntry({ id: 'app.infinia.a', name: '表格大师' })], installed: [], updates: [] }),
    })
    await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')
    const before = harness.requests.filter((request) => request.url.pathname === '/api/v1/store/installed').length

    pump.emit({
      seq: 9,
      ts: TS,
      sessionId: '',
      turnId: null,
      type: 'notification.created',
      payload: { notificationId: 'n_1', level: 'info', kind: 'info', title: 'hello' },
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(harness.requests.filter((request) => request.url.pathname === '/api/v1/store/installed')).toHaveLength(before)
  })
})
