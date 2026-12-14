// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: rewritten against the real detail pane (recording fake Api, zh copy, vaul settle helper as in headers.test) — the search/filter/bulk-action/stale cases have no counterpart in the three-section drawer, so the kept shape covers open-via-button, sections/counts/defaults, apply body {add,keep} + cache refresh, nothing-changed disabled apply, and the inline error states with hint + retry (E132–E135).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ModelList, Provider } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../../../../test/fakePlatform.js'
import { initI18n } from '../../../../i18n/index.js'
import { PlatformProvider } from '../../../../platform/PlatformProvider.js'
import { ProviderDetail } from '../../ProviderDetail.js'

/**
 * The sync-preview drawer through the detail pane (specs/web R66, card C9;
 * adapted subset of Cherry Studio `ModelListSyncDrawer.test.tsx`): the
 * 同步模型 button opens the drawer, the three sections render with the R66
 * defaults, apply sends the selection to the sync route and refreshes the
 * caches, nothing-changed disables 应用, and preview/apply failures render
 * inline with the manual-add hint and a retry.
 */

const INITIAL_MODELS: ModelList = {
  items: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096 },
    { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384 },
  ],
  nextCursor: null,
}

const PREVIEW = {
  added: [
    { id: 'm-c', providerId: 'p_1', label: 'Model C', contextWindow: 32768, maxOutput: 4096, enabled: true, kind: 'chat' as const },
    { id: 'm-d', providerId: 'p_1', label: 'Model D', contextWindow: 4096, maxOutput: 1024, enabled: true, kind: 'embedding' as const },
  ],
  missing: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096, enabled: true, kind: 'chat' as const },
  ],
  unchanged: ['m-b'],
}

const APPLIED: ModelList = {
  items: [
    { id: 'm-a', providerId: 'p_1', label: 'Model A', contextWindow: 8192, maxOutput: 4096, enabled: true, kind: 'chat' as const },
    { id: 'm-b', providerId: 'p_1', label: 'Model B', contextWindow: 128000, maxOutput: 16384, enabled: true, kind: 'chat' as const },
    { id: 'm-c', providerId: 'p_1', label: 'Model C', contextWindow: 32768, maxOutput: 4096, enabled: true, kind: 'chat' as const },
  ],
  nextCursor: null,
}

function provider(): Provider {
  return {
    id: 'p_1',
    providerType: 'openai-compatible',
    name: 'DeepSeek',
    presetId: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    hasApiKey: true,
  }
}

interface SyncWorld {
  requests: RecordedRequest[]
  setPreviewStatus(status: number): void
  setSyncStatus(status: number): void
  setPreviewPayload(payload: unknown): void
}

/** Mounts the real ProviderDetail over a fake api with the sync routes. */
function renderDetailWithSync(): SyncWorld {
  let stored = provider()
  let previewStatus = 200
  let previewPayload: unknown = PREVIEW
  let syncStatus = 200
  let synced = false
  const record: RecordedRequest[] = []
  const platform = createFakePlatform()
  const onSaved = vi.fn()
  const onRemoved = vi.fn()
  const { api } = createFakeApi((request) => {
    record.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/providers/p_1/models/sync/preview') {
      if (previewStatus !== 200) {
        return jsonResponse(previewStatus, { error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'model listing failed: endpoint unreachable' } })
      }
      return jsonResponse(200, previewPayload)
    }
    if (path === '/api/v1/providers/p_1/models/sync') {
      if (syncStatus !== 200) {
        return jsonResponse(syncStatus, { error: { code: 'UPSTREAM_PROVIDER_FAILED', message: 'model listing failed: endpoint unreachable' } })
      }
      synced = true
      return jsonResponse(200, APPLIED)
    }
    // After an applied sync the pane's invalidated models query refetches —
    // a real server would answer with the synced list.
    if (path === '/api/v1/providers/p_1/models') return jsonResponse(200, synced ? APPLIED : INITIAL_MODELS)
    if (path === '/api/v1/providers/p_1' && request.method === 'PATCH') {
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<Provider>
      if (body.name !== undefined) stored = { ...stored, name: body.name }
      return jsonResponse(200, stored)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  function Fixture(): ReactNode {
    const [current, setCurrent] = useState(stored)
    return (
      <PlatformProvider platform={platform}>
        <ApiProvider api={api}>
          <ProviderDetail
            provider={current}
            onSaved={(saved) => {
              setCurrent(saved)
              onSaved(saved)
            }}
            onRemoved={onRemoved}
          />
        </ApiProvider>
      </PlatformProvider>
    )
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <Fixture />
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return {
    requests: record,
    setPreviewStatus: (status) => {
      previewStatus = status
    },
    setSyncStatus: (status) => {
      syncStatus = status
    },
    setPreviewPayload: (payload) => {
      previewPayload = payload
    },
  }
}

/**
 * vaul injects its slide keyframes at import time, so jsdom resolves an
 * animation-name on the closing drawer and radix Presence waits for the
 * animationend that jsdom never fires — dispatch synthetic events so a
 * closed drawer actually unmounts (same approach as detail/headers.test).
 */
function settleDrawerClose(): void {
  for (const dialog of document.querySelectorAll('[data-part="provider-sync-drawer"]')) {
    const computed = window.getComputedStyle(dialog).animationName
    for (const animationName of new Set([computed, 'slideFromRight', 'slideToRight'])) {
      if (animationName === '' || animationName === 'none') continue
      const event = new Event('animationend')
      Object.defineProperty(event, 'animationName', { value: animationName })
      dialog.dispatchEvent(event)
    }
  }
}

afterEach(() => {
  settleDrawerClose()
  cleanup()
})

/**
 * The drawer portal of the CURRENT test: closed drawers from earlier tests
 * can linger in document.body (radix Presence), so every drawer-internal
 * query is scoped with `within` on the last dialog.
 */
function drawerScope(): HTMLElement {
  const dialogs = document.querySelectorAll('[data-part="provider-sync-drawer"]')
  return dialogs[dialogs.length - 1] as HTMLElement
}

/** Opens the drawer via the pane's 同步模型 button. */
async function openDrawer(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: '同步模型' }))
  // The vaul drawer renders as a dialog named by its title (R66).
  const dialog = await screen.findByRole('dialog', { name: '同步模型' })
  return (dialog.querySelector('[data-part="provider-sync-drawer"]') as HTMLElement) ?? drawerScope()
}

/** Waits for the preview to land inside the drawer and returns its scope. */
async function openDrawerWithPreview(): Promise<HTMLElement> {
  const dialog = await openDrawer()
  await within(dialog).findByText('新增')
  return dialog
}

/** Clicks the checkbox of one preview row inside the drawer scope. */
function toggleRow(dialog: HTMLElement, modelId: string): void {
  const row = within(dialog).getByText(modelId).closest('[data-part="sync-row"]') as HTMLElement | null
  if (row === null) throw new Error(`no sync row for ${modelId}`)
  fireEvent.click(row.querySelector('button[role="checkbox"], input[type="checkbox"], [role="switch"]') as HTMLInputElement)
}

/** The apply button inside the drawer scope, by its change-count label. */
function applyButton(dialog: HTMLElement, count: number): HTMLButtonElement {
  return within(dialog).getByRole('button', { name: `应用（${count} 项变更）` }) as HTMLButtonElement
}

it('opens via 同步模型 and renders the three sections with the R66 defaults (E132)', async () => {
  await initI18n()
  renderDetailWithSync()
  const dialog = await openDrawerWithPreview()
  expect(within(dialog).getByText('新增')).toBeTruthy()
  expect(within(dialog).getByText('· 2')).toBeTruthy()
  expect(within(dialog).getByText('保留（上游已下架）')).toBeTruthy()
  expect(within(dialog).getByText('未变化')).toBeTruthy()
  // Every added and missing row is checked by default; the apply button
  // counts 2 adds + 0 dropped keeps = 2 changes (keeping is not a change).
  for (const id of ['m-c', 'm-d', 'm-a']) {
    const row = within(dialog).getByText(id).closest('[data-part="sync-row"]') as HTMLElement | null
    expect(row).toBeTruthy()
    const box = row!.querySelector('button[role="checkbox"], input[type="checkbox"], [role="switch"]') as HTMLInputElement
    expect(box.getAttribute('aria-checked') ?? box.checked).toBeTruthy()
  }
  // The unchanged section is collapsed until its header is clicked (the
  // pane's own model rows also mention m-b — scope to the section).
  const unchanged = dialog.querySelector('[data-part="sync-section-unchanged"]') as HTMLElement
  expect(unchanged).toBeTruthy()
  expect(within(unchanged).queryByText('m-b')).toBeNull()
  fireEvent.click(within(unchanged).getByRole('button', { name: '展开或收起未变化模型' }))
  expect(within(unchanged).getByText('m-b')).toBeTruthy()
  expect(applyButton(dialog, 2).disabled).toBe(false)
})

it('applies the selection to the sync route and refreshes the model list (E133)', async () => {
  await initI18n()
  const world = renderDetailWithSync()
  const dialog = await openDrawerWithPreview()
  // Uncheck m-d: the apply body then carries only m-c as added, and the
  // change count drops to 1 (keeping m-a is not a change).
  toggleRow(dialog, 'm-d')
  fireEvent.click(applyButton(dialog, 1))
  expect(await screen.findByText('同步完成')).toBeTruthy()
  const sync = world.requests.find((r) => r.url.pathname === '/api/v1/providers/p_1/models/sync')
  expect(sync?.method).toBe('POST')
  expect(JSON.parse(sync?.bodyText ?? '')).toEqual({ add: ['m-c'], keep: ['m-a'] })
  // The drawer closed (settle the vaul exit animation) and the applied list
  // replaced the pane's model list.
  await waitFor(() => {
    settleDrawerClose()
    expect(document.querySelector('[data-part="provider-sync-drawer"]')).toBeNull()
  })
  expect(await screen.findByText('Model C')).toBeTruthy()
})

it('disables 应用 when nothing changes (E134)', async () => {
  await initI18n()
  const world = renderDetailWithSync()
  world.setPreviewPayload({ added: [], missing: [], unchanged: [] })
  const dialog = await openDrawer()
  expect(await within(dialog).findByText('已是最新。')).toBeTruthy()
  const apply = applyButton(dialog, 0)
  expect(apply.disabled).toBe(true)
  fireEvent.click(apply)
  expect(world.requests.some((r) => r.url.pathname === '/api/v1/providers/p_1/models/sync')).toBe(false)
  // Reopening with a non-empty preview: unchecking every ADDED row (the
  // kept missing row stays checked = no change from it) disables apply at 0;
  // unchecking a keep row would be a change (a drop), so it stays checked.
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => {
    settleDrawerClose()
    expect(document.querySelector('[data-part="provider-sync-drawer"]')).toBeNull()
  })
  world.setPreviewPayload(PREVIEW)
  const reopened = await openDrawerWithPreview()
  toggleRow(reopened, 'm-c')
  toggleRow(reopened, 'm-d')
  const drained = applyButton(reopened, 0)
  expect(drained.disabled).toBe(true)
  fireEvent.click(drained)
  expect(world.requests.filter((r) => r.url.pathname === '/api/v1/providers/p_1/models/sync')).toHaveLength(0)
})

it('renders the preview failure inline with the manual hint and retries (E135)', async () => {
  await initI18n()
  const world = renderDetailWithSync()
  world.setPreviewStatus(502)
  const dialog = await openDrawer()
  expect(await within(dialog).findByText('模型列表加载失败：model listing failed: endpoint unreachable')).toBeTruthy()
  expect(within(dialog).getByText('该提供商无法自动获取模型，可在模型列表手动添加。')).toBeTruthy()
  expect(within(dialog).queryByText('新增')).toBeNull()
  expect(within(dialog).queryByRole('button', { name: /^应用/ })).toBeNull()
  world.setPreviewStatus(200)
  fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
  expect(await within(dialog).findByText('新增')).toBeTruthy()
})

it('an apply failure keeps the drawer open with the selection and retries (E135)', async () => {
  await initI18n()
  const world = renderDetailWithSync()
  world.setSyncStatus(502)
  const dialog = await openDrawerWithPreview()
  fireEvent.click(applyButton(dialog, 2))
  expect(await within(dialog).findByText('模型列表加载失败：model listing failed: endpoint unreachable')).toBeTruthy()
  expect(document.querySelector('[data-part="provider-sync-drawer"]')).toBeTruthy()
  world.setSyncStatus(200)
  expect(world.requests.filter((r) => r.url.pathname === '/api/v1/providers/p_1/models/sync')).toHaveLength(1)
  const retries = within(dialog).getAllByRole('button', { name: '重试' })
  fireEvent.click(retries[retries.length - 1]!)
  await screen.findByText('同步完成')
  expect(world.requests.filter((r) => r.url.pathname === '/api/v1/providers/p_1/models/sync')).toHaveLength(2)
})
