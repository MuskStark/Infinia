/*
 * 个人信息 page (specs/web R134 / E252, card R10.24): the two cards (账号 /
 * 云服务), the account state's three phases with their actions, the coded
 * error line, the `account.updated` redraw, the loading and failed rows and
 * the cloud-service save refusal. Everything runs on the fake fetch and the
 * fake event pump (chatHarness) — no network.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { AccountState } from '@infinia/v2-protocol'

import { ApiProvider } from '../../chat/session/api.js'
import { createEventPump, createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import { createFakePlatform, type FakePlatform } from '../../test/fakePlatform.js'
import { initI18n } from '../../i18n/index.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { useAccountStore } from '../../state/accountStore.js'
import { PRIMARY_BUTTON_CLASS } from '../controls.js'
import { ProfilePage } from '../pages/ProfilePage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  useAccountStore.setState({ status: 'loading', state: null })
})

const AMING: NonNullable<AccountState['account']> = {
  id: 'acc_0123456789ab',
  email: 'a@b.co',
  displayName: '阿明',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: '2026-12-01T08:00:00.000Z',
}

const SIGNED_OUT: AccountState = {
  state: 'signed-out',
  account: null,
  authorizing: null,
  lastErrorCode: null,
}

const AUTHORIZING: AccountState = {
  state: 'authorizing',
  account: null,
  authorizing: {
    authorizeUrl: 'https://cloud.example/authorize?response_type=code&client_id=infinia-desktop&state=st',
    startedAt: '2026-12-12T10:00:00.000Z',
  },
  lastErrorCode: null,
}

const SIGNED_IN: AccountState = {
  state: 'signed-in',
  account: AMING,
  authorizing: null,
  lastErrorCode: null,
  offline: false,
}

const OFFLINE: AccountState = { ...SIGNED_IN, offline: true }
const INVALID_GRANT: AccountState = { ...SIGNED_OUT, lastErrorCode: 'INVALID_GRANT' }

const CONFIG = { url: 'https://cloud.example', storeKey: '', allowPrivate: false }

interface World {
  requests: RecordedRequest[]
  platform: FakePlatform
  pump: ReturnType<typeof createEventPump>
  /** The state the fake backend currently answers GET /account with. */
  setCurrent(next: AccountState): void
  /** Overrides the PATCH /store/config answer (default: applies and 200s). */
  setPatchAnswer(answer: FetchHandler): void
}

/** Renders /settings/profile through a minimal router with the full provider
    stack; the fake handler answers the mutable account/config world. */
function renderPage(
  initial: AccountState,
  options: { holdAccountGet?: boolean; failAccountGet?: boolean } = {},
): World {
  const pump = createEventPump()
  const platform = createFakePlatform()
  const world: { account: AccountState; config: typeof CONFIG; patchAnswer: FetchHandler | null } = {
    account: initial,
    config: CONFIG,
    patchAnswer: null,
  }
  const fake = createFakeApi((request) => {
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/account') {
      if (options.holdAccountGet === true) return new Promise<Response>(() => {})
      if (options.failAccountGet === true) {
        return jsonResponse(500, { error: { code: 'UPSTREAM_STORE_FAILED', message: 'down' } })
      }
      return jsonResponse(200, world.account)
    }
    if (request.method === 'POST' && pathname === '/api/v1/account/sign-in') {
      world.account = AUTHORIZING
      return jsonResponse(202, world.account)
    }
    if (request.method === 'POST' && pathname === '/api/v1/account/sign-in/cancel') {
      world.account = SIGNED_OUT
      return jsonResponse(200, world.account)
    }
    if (request.method === 'POST' && pathname === '/api/v1/account/sign-out') {
      world.account = SIGNED_OUT
      return jsonResponse(200, world.account)
    }
    if (request.method === 'GET' && pathname === '/api/v1/store/config') return jsonResponse(200, world.config)
    if (request.method === 'PATCH' && pathname === '/api/v1/store/config') {
      if (world.patchAnswer !== null) return world.patchAnswer(request)
      world.config = { ...world.config, ...(JSON.parse(request.bodyText ?? '{}') as Partial<typeof CONFIG>) }
      return jsonResponse(200, world.config)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const record = fake.requests
  const rootRoute = createRootRoute()
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'settings/$section',
    component: () => <ProfilePage connect={pump.connect} />,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute]),
    history: createMemoryHistory({ initialEntries: ['/settings/profile'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={platform}>
            <ApiProvider api={fake.api}>
              <RouterProvider router={router} />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return {
    requests: record,
    platform,
    pump,
    setCurrent: (next) => {
      world.account = next
    },
    setPatchAnswer: (answer) => {
      world.patchAnswer = answer
    },
  }
}


/** Waits for one `data-part` element (the package has no jest-dom; the
    data-part markers are the codebase's convention). */
async function part(selector: string): Promise<HTMLElement> {
  return await waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector)
    if (element === null) throw new Error(`waiting for ${selector}`)
    return element
  })
}

describe('ProfilePage (card R10.24, E252)', () => {
  it('renders the two cards 账号 and 云服务, each marked account-page-card (E252)', async () => {
    renderPage(SIGNED_OUT)
    expect(await screen.findByTestId('account-card')).toBeTruthy()
    expect(document.querySelectorAll('[data-part="account-page-card"]')).toHaveLength(2)
    expect(screen.getByText('账号')).toBeTruthy()
    expect(screen.getByText('云服务')).toBeTruthy()
    // The page keeps the shared column and no placeholder card any more.
    expect(document.querySelector('[data-part="settings-column"]')).not.toBeNull()
    expect(document.querySelector('[data-page="settings-profile"]')).not.toBeNull()
    expect(document.querySelector('[data-part="settings-placeholder-card"]')).toBeNull()
  })

  it('signed-out: 未登录 name slot, the primary 登录 Infinia 账号 button POSTs sign-in (E252)', async () => {
    const { requests } = renderPage(SIGNED_OUT)
    expect(await screen.findByText('未登录')).toBeTruthy()
    expect(screen.getByText('登录后可以向商店发布插件。本地功能不需要登录。')).toBeTruthy()
    const button = screen.getByRole('button', { name: '登录 Infinia 账号' })
    // The primary button is unmistakable: it carries the shared primary class.
    expect(button.className).toContain(PRIMARY_BUTTON_CLASS)
    fireEvent.click(button)
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/account/sign-in')).toBe(true)
    })
    // The answering state (authorizing) redraws the row without a refresh.
    expect(await screen.findByText('正在等待授权…')).toBeTruthy()
  })

  it('authorizing: the spinner row, 重新打开授权页 opens the browser, 取消 POSTs cancel (E252)', async () => {
    const { requests, platform } = renderPage(AUTHORIZING)
    expect(await screen.findByText('正在等待授权…')).toBeTruthy()
    // The waiting name slot carries the loading circle.
    const spinner = document.querySelector('[data-testid="account-identity"] .animate-spin')
    expect(spinner).not.toBeNull()
    expect(screen.getByText('已打开浏览器，请在那里完成登录。')).toBeTruthy()
    // While authorizing, the authorization page can be reopened (same URL).
    fireEvent.click(screen.getByRole('button', { name: '重新打开授权页' }))
    expect(platform.openExternal).toHaveBeenCalledWith(AUTHORIZING.authorizing?.authorizeUrl)
    // Cancelling posts cancel and lands back on the signed-out row.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/account/sign-in/cancel')).toBe(true)
    })
    expect(await screen.findByText('登录后可以向商店发布插件。本地功能不需要登录。')).toBeTruthy()
  })

  it('signed-in: 阿明 / a@b.co, the account center opens in the browser, 退出登录 POSTs sign-out (E252)', async () => {
    const { requests, platform } = renderPage(SIGNED_IN)
    expect(await screen.findByText('阿明')).toBeTruthy()
    expect(screen.getByText('a@b.co')).toBeTruthy()
    expect(screen.getByText('已验证')).toBeTruthy()
    // The account center opens the cloud origin from the store config.
    fireEvent.click(screen.getByRole('button', { name: '在浏览器中打开账号中心' }))
    expect(platform.openExternal).toHaveBeenCalledWith('https://cloud.example/account')
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'POST' && r.url.pathname === '/api/v1/account/sign-out')).toBe(true)
    })
    // Back to signed-out, the hint line returns.
    expect(await screen.findByText('登录后可以向商店发布插件。本地功能不需要登录。')).toBeTruthy()
  })

  it('signed-in offline: shows the last-synced notice (E252)', async () => {
    renderPage(OFFLINE)
    expect(await screen.findByText('阿明')).toBeTruthy()
    expect(screen.getByText('无法连接账号服务，显示的是上次同步的资料。')).toBeTruthy()
  })

  it('lastErrorCode INVALID_GRANT renders one role=alert line with the coded copy (E252)', async () => {
    renderPage(INVALID_GRANT)
    expect(await screen.findByText('未登录')).toBeTruthy()
    const alert = document.querySelector('[data-part="account-error"]')
    expect(alert).not.toBeNull()
    expect(alert?.getAttribute('role')).toBe('alert')
    expect(alert?.textContent).toBe('登录凭据已失效，请重新登录。')
  })

  it('redraws when an account.updated frame arrives after the mount (E252)', async () => {
    const world = renderPage(SIGNED_OUT)
    expect(await screen.findByText('未登录')).toBeTruthy()
    world.setCurrent(SIGNED_IN)
    world.pump.emit({
      seq: 1,
      ts: '2026-12-12T10:01:00.000Z',
      sessionId: '',
      turnId: null,
      type: 'account.updated',
      payload: SIGNED_IN,
    })
    // No user refresh: the pushed state redraws the identity row.
    expect(await screen.findByText('阿明')).toBeTruthy()
    expect(screen.queryByText('未登录')).toBeNull()
  })

  it('shows one loading row before the first state arrives', async () => {
    renderPage(SIGNED_OUT, { holdAccountGet: true })
    expect(await part('[data-part="account-loading"]')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '登录 Infinia 账号' })).toBeNull()
  })

  it('a failed first GET shows the alert and 重试', async () => {
    renderPage(SIGNED_OUT, { failAccountGet: true })
    expect(await part('[data-part="account-load-failed"]')).toBeTruthy()
    expect(document.querySelector('[data-part="account-load-failed"]')?.getAttribute('role')).toBe('alert')
    expect(screen.queryByRole('button', { name: '登录 Infinia 账号' })).toBeNull()
    // The retry asks again (still failing here): the alert stays.
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="account-load-failed"]')).toHaveLength(1)
    })
  })

  it('a refused cloud-service save lands under the address field with no success toast (E252)', async () => {
    const world = renderPage(SIGNED_IN)
    const url = (await part('[data-part="store-config-url"]')) as HTMLInputElement
    expect(url.getAttribute('placeholder')).toBe('留空使用官方服务')
    // The save button arms once the configuration (draft + base) has loaded.
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    })
    fireEvent.change(url, { target: { value: '127.0.0.1:24180' } })
    world.setPatchAnswer(() =>
      jsonResponse(400, {
        error: { code: 'INVALID_BODY', message: 'body/url must match "refine"', details: { path: 'url' } },
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(world.requests.some((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/store/config')).toBe(true)
    })
    const errorLine = await part('[data-part="store-config-error-url"]')
    expect(errorLine.getAttribute('role')).toBe('alert')
    expect(errorLine.textContent).toContain('https://')
    // The card shows no success toast on a refusal.
    expect(screen.queryByText('商店设置已保存')).toBeNull()
  })

  it('an unchanged cloud-service save sends no PATCH and toasts nothing', async () => {
    const world = renderPage(SIGNED_IN)
    await part('[data-part="store-config-url"]')
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      // The save hook resolved: the save button is enabled again.
      expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    })
    expect(world.requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
    expect(screen.queryByText('商店设置已保存')).toBeNull()
  })
})
