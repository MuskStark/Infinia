/*
 * Card W5 acceptance (ui-workflow R23, specs/runs R17/R18): the webhook
 * triggers card under 运行历史 renders one row per trigger of this workflow
 * (name + status dot + monospace URL + 复制 + enable switch + 投递记录 +
 * row menu), toggles through the whole-replace PUT, deletes only after the
 * danger confirm, creates through the dialog and reveals the secret exactly
 * once (gone after 我已保存), rotates from the row menu after a confirm,
 * and expands the delivery ledger with a cursor-driven 加载更多. A copy
 * failure toasts. Fake fetch + platform stub — no network.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Platform } from '@infinia/v2-client'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { createFakeApi, jsonResponse, noContentResponse, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import { WebhookCard } from './WebhookCard.js'

beforeAll(async () => {
  // jsdom lacks ResizeObserver; the dialog's Radix Switch measures through one.
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
  await initI18n()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

const WORKFLOW_ID = 'w_1'

const WEBHOOK_ENABLED = {
  id: 'wh_1',
  name: '构建通知',
  workflowId: WORKFLOW_ID,
  input: { branch: 'main' },
  sandbox: 'read-only',
  enabled: true,
  publicUrl: 'http://127.0.0.1:8787/api/v1/hooks/wh_1',
  createdAt: nowIso(),
}

const WEBHOOK_DISABLED = {
  id: 'wh_2',
  name: '定时同步',
  workflowId: WORKFLOW_ID,
  enabled: false,
  publicUrl: 'http://127.0.0.1:8787/api/v1/hooks/wh_2',
  createdAt: nowIso(),
}

/** Other workflows' triggers must not appear on this workflow's card. */
const WEBHOOK_FOREIGN = {
  id: 'wh_9',
  name: '别的工作流的',
  workflowId: 'w_other',
  enabled: true,
  publicUrl: 'http://127.0.0.1:8787/api/v1/hooks/wh_9',
  createdAt: nowIso(),
}

const DELIVERIES_PAGE_1 = [
  { id: 'd_1', at: nowIso(), status: 'accepted', runId: 'r_1' },
  { id: 'd_2', at: nowIso(), status: 'rejected', reason: 'WEBHOOK_SIGNATURE_INVALID' },
]

const DELIVERIES_PAGE_2 = [{ id: 'd_3', at: nowIso(), status: 'accepted', runId: 'r_3' }]

interface WebhookWorld {
  handler: FetchHandler
  requests: RecordedRequest[]
  webhooks: unknown[]
}

function webhookWorld(): WebhookWorld {
  const requests: RecordedRequest[] = []
  const webhooks: unknown[] = [{ ...WEBHOOK_ENABLED }, { ...WEBHOOK_DISABLED }, { ...WEBHOOK_FOREIGN }]
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/webhooks') {
      return jsonResponse(200, { items: webhooks, nextCursor: null })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/webhooks/wh_1') {
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
      const updated = { ...WEBHOOK_ENABLED, ...body }
      webhooks[0] = updated
      return jsonResponse(200, updated)
    }
    if (request.method === 'DELETE' && pathname === '/api/v1/webhooks/wh_1') {
      webhooks.splice(0, 1)
      return noContentResponse()
    }
    if (request.method === 'POST' && pathname === '/api/v1/webhooks') {
      const body = JSON.parse(request.bodyText ?? '{}') as Record<string, unknown>
      const created = {
        id: 'wh_new',
        name: body.name,
        workflowId: body.workflowId,
        ...(body.input !== undefined ? { input: body.input } : {}),
        ...(body.sandbox !== undefined ? { sandbox: body.sandbox } : {}),
        enabled: body.enabled ?? true,
        secret: 'sec-plain-1234',
        publicUrl: 'http://127.0.0.1:8787/api/v1/hooks/wh_new',
        createdAt: nowIso(),
      }
      webhooks.push(created)
      return jsonResponse(201, created)
    }
    if (request.method === 'POST' && pathname === '/api/v1/webhooks/wh_2/rotate') {
      const rotated = { ...WEBHOOK_DISABLED, secret: 'sec-rotated-5678' }
      webhooks[1] = rotated
      return jsonResponse(200, rotated)
    }
    if (request.method === 'GET' && pathname === '/api/v1/webhooks/wh_1/deliveries') {
      const cursor = request.url.searchParams.get('cursor')
      if (cursor === 'cur-2') return jsonResponse(200, { items: DELIVERIES_PAGE_2, nextCursor: null })
      return jsonResponse(200, { items: DELIVERIES_PAGE_1, nextCursor: 'cur-2' })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests, webhooks }
}

function platformStub(overrides: Partial<Platform> = {}): Platform {
  return {
    pickFiles: async () => [],
    pickDirectory: async () => null,
    pickFilePath: async () => null,
    openExternal: async () => {},
    revealInFolder: async () => false,
    copyText: async () => {},
    copyImageToClipboard: async () => {},
    notify: async () => {},
    windowControls: () => ({
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
    }),
    restartBackend: async () => {},
    checkForUpdate: async () => ({ available: false }),
    capabilities: () => ({ desktop: false, systemNotifications: false, updates: false }),
    ...overrides,
  }
}

interface MountOptions {
  platform?: Platform | undefined
}

function renderCard(world: WebhookWorld, options: MountOptions = {}): void {
  const fake = createFakeApi(world.handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const tree: ReactNode = (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <PlatformProvider platform={options.platform ?? platformStub()}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <WebhookCard workflowId={WORKFLOW_ID} api={fake.api} />
            </DialogHost>
          </ToastHost>
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>
  )
  render(tree)
}

const rowOf = (webhookId: string): HTMLElement => {
  const found = document.querySelector(`[data-part="webhook-row"][data-webhook-id="${webhookId}"]`)
  if (found === null) throw new Error(`webhook row not found: ${webhookId}`)
  return found as HTMLElement
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  await waitFor(() => {
    expect(predicate()).toBe(true)
  })
}

describe('WebhookCard (ui-workflow R23)', () => {
  it('renders one row per trigger of this workflow with dot, url, copy and actions', async () => {
    renderCard(webhookWorld())
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    // Only this workflow's triggers show.
    expect(document.querySelectorAll('[data-part="webhook-row"]').length).toBe(2)
    expect(screen.queryByText('别的工作流的')).toBeNull()
    // Status dot: filled when enabled, hollow otherwise.
    expect(rowOf('wh_1').querySelector('[data-part="webhook-dot"]')?.getAttribute('data-enabled')).toBe('true')
    expect(rowOf('wh_2').querySelector('[data-part="webhook-dot"]')?.getAttribute('data-enabled')).toBe('false')
    // The URL is monospace and truncated, with a 复制 control and the switch.
    expect(rowOf('wh_1').textContent).toContain('/api/v1/hooks/wh_1')
    expect(rowOf('wh_1').querySelector('[data-part="webhook-url"]')?.className).toContain('mono')
    expect(screen.getAllByRole('button', { name: '复制' }).length).toBe(2)
    expect(screen.getByRole('switch', { name: '启用或停用 构建通知' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '投递记录' }).length).toBe(2)
  })

  it('toggles through the whole-replace PUT carrying the current fields (R23)', async () => {
    const world = webhookWorld()
    renderCard(world)
    const toggle = await screen.findByRole('switch', { name: '启用或停用 构建通知' })
    fireEvent.click(toggle)
    await waitFor(() => {
      const put = world.requests.find((request) => request.method === 'PUT' && request.url.pathname === '/api/v1/webhooks/wh_1')
      expect(put !== undefined).toBe(true)
    })
    const put = world.requests.find((request) => request.method === 'PUT')!
    // Whole replace: every mutable field rides along, `enabled` flipped.
    expect(JSON.parse(put.bodyText ?? '{}')).toEqual({
      name: '构建通知',
      workflowId: WORKFLOW_ID,
      input: { branch: 'main' },
      sandbox: 'read-only',
      enabled: false,
    })
  })

  it('deletes only after the danger confirm dialog (R23)', async () => {
    const world = webhookWorld()
    renderCard(world)
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!)
    expect(await screen.findByText(/将删除「构建通知」/)).toBeTruthy()
    // Cancel keeps the row.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByText(/将删除「构建通知」/)).toBeNull()
    })
    expect(world.requests.some((request) => request.method === 'DELETE')).toBe(false)
    // Confirm goes through DELETE and drops the row.
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]!)
    await screen.findByText(/将删除「构建通知」/)
    const dialogButtons = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(dialogButtons[dialogButtons.length - 1]!)
    await waitFor(() => {
      expect(
        world.requests.some(
          (request) => request.method === 'DELETE' && request.url.pathname === '/api/v1/webhooks/wh_1',
        ),
      ).toBe(true)
    })
    await waitUntil(() => document.querySelector('[data-webhook-id="wh_1"]') === null)
    expect(await screen.findByText('已删除「构建通知」')).toBeTruthy()
  })

  it('creates a webhook, shows the secret exactly once and forgets it after 我已保存 (R23)', async () => {
    const world = webhookWorld()
    renderCard(world)
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    fireEvent.click(screen.getByRole('button', { name: '新建 Webhook' }))
    fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '发布通知' } })
    fireEvent.change(screen.getByLabelText('输入（JSON，可选）'), { target: { value: '{"branch":"main"}' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => {
      const post = world.requests.find((request) => request.method === 'POST' && request.url.pathname === '/api/v1/webhooks')
      expect(post !== undefined).toBe(true)
    })
    const post = world.requests.find((request) => request.method === 'POST')!
    expect(JSON.parse(post.bodyText ?? '{}')).toMatchObject({
      name: '发布通知',
      workflowId: WORKFLOW_ID,
      input: { branch: 'main' },
      enabled: true,
    })
    // The secret view: plaintext once, the curl example with the placeholder.
    expect(await screen.findByText('sec-plain-1234')).toBeTruthy()
    expect(screen.getByText('请立即保存密钥')).toBeTruthy()
    const curl = screen.getByTestId('webhook-curl')?.textContent ?? ''
    expect(curl).toContain("curl -X POST 'http://127.0.0.1:8787/api/v1/hooks/wh_new'")
    expect(curl).toContain('x-infinia-timestamp: <时间戳>')
    expect(curl).toContain('x-infinia-event-id: <事件 ID>')
    expect(curl).toContain('x-infinia-signature: <签名>')
    // 我已保存 closes and the secret never renders again.
    fireEvent.click(screen.getByRole('button', { name: '我已保存' }))
    await waitFor(() => {
      expect(screen.queryByText('sec-plain-1234')).toBeNull()
    })
    expect(screen.queryByText('请立即保存密钥')).toBeNull()
  })

  it('blocks the create on invalid input JSON without a request (R8 reuse)', async () => {
    const world = webhookWorld()
    renderCard(world)
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    fireEvent.click(screen.getByRole('button', { name: '新建 Webhook' }))
    fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '发布通知' } })
    fireEvent.change(screen.getByLabelText('输入（JSON，可选）'), { target: { value: '{branch:' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(world.requests.some((request) => request.method === 'POST')).toBe(false)
    // R8 shape: 「<label>：不是合法的 JSON」 with the field's own label.
    expect(screen.getByText('输入（JSON，可选）：不是合法的 JSON')).toBeTruthy()
    expect(screen.queryByText('请立即保存密钥')).toBeNull()
  })

  it('rotates the secret from the row menu after a confirm and shows the new secret once (R23)', async () => {
    const world = webhookWorld()
    renderCard(world)
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    // The row menu carries 轮换密钥 (no 编辑 — the spec does not define one).
    expect(screen.getAllByRole('button', { name: '更多操作' }).length).toBe(2)
    const secondRowMenu = rowOf('wh_2').querySelector('[data-part="webhook-menu"]')
    expect(secondRowMenu).not.toBeNull()
    // Radix menus open on the keyboard path in jsdom (the chat menu tests).
    fireEvent.keyDown(secondRowMenu as HTMLElement, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '轮换密钥' }))
    // The confirm dialog, then the rotate call and the one-time reveal.
    expect(await screen.findByText(/新密钥只显示一次/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '轮换' }))
    await waitFor(() => {
      expect(
        world.requests.some(
          (request) => request.method === 'POST' && request.url.pathname === '/api/v1/webhooks/wh_2/rotate',
        ),
      ).toBe(true)
    })
    expect(await screen.findByText('sec-rotated-5678')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '我已保存' }))
    await waitFor(() => {
      expect(screen.queryByText('sec-rotated-5678')).toBeNull()
    })
  })

  it('expands the delivery ledger under the row and loads more with the cursor (R18)', async () => {
    const world = webhookWorld()
    renderCard(world)
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    fireEvent.click(screen.getAllByRole('button', { name: '投递记录' })[0]!)
    // First page (20 max): accepted carries the run link, rejected the reason.
    expect(await screen.findByText('已接受')).toBeTruthy()
    expect(screen.getByText('WEBHOOK_SIGNATURE_INVALID')).toBeTruthy()
    const first = world.requests.find(
      (request) => request.method === 'GET' && request.url.pathname === '/api/v1/webhooks/wh_1/deliveries',
    )
    expect(first?.url.searchParams.get('cursor')).toBeNull()
    // 加载更多 rides the cursor of the previous answer.
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }))
    await waitFor(() => {
      const second = world.requests.filter(
        (request) => request.method === 'GET' && request.url.pathname === '/api/v1/webhooks/wh_1/deliveries',
      )
      expect(second.length).toBe(2)
      expect(second[1]?.url.searchParams.get('cursor')).toBe('cur-2')
    })
    await waitUntil(() => document.querySelector('[data-delivery-id="d_3"]') !== null)
    // The last answer carries no cursor: the button is gone (R18/R26).
    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
  })

  it('toasts on a failed copy (R23)', async () => {
    const world = webhookWorld()
    renderCard(world, {
      platform: platformStub({
        copyText: async () => {
          throw new Error('clipboard unavailable')
        },
      }),
    })
    await waitUntil(() => document.querySelector('[data-part="webhook-row"]') !== null)
    fireEvent.click(screen.getAllByRole('button', { name: '复制' })[0]!)
    expect(await screen.findByText('复制失败')).toBeTruthy()
  })

  it('shows the empty state for a workflow without triggers (R23)', async () => {
    const world = webhookWorld()
    world.webhooks.length = 0
    renderCard(world)
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/webhooks')).toBe(true)
    })
    expect(await screen.findByText('还没有 Webhook 触发器')).toBeTruthy()
    expect(screen.getByRole('button', { name: '新建 Webhook' })).toBeTruthy()
  })
})
