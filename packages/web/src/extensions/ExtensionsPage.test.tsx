/*
 * F4.6 acceptance: the overview lists skills and MCP servers together with
 * their sources; the skill toggle PATCHes /skills/:id; a failed toggle rolls
 * back and toasts; uninstalling a built-in skill answers the 409 with the
 * 内置技能不可卸载 toast; a local skill uninstalls and disappears; an MCP
 * row opens the server's settings detail with the ?server= deep link; the
 * default uninstall path DELETEs through the client Api and parses the
 * envelope (〔2026-12-03 补〕: the bootstrap adapter is gone). Fake fetch
 * Api — no network.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
  useSearch,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { Skill } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../i18n/index.js'
import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, noContentResponse, type FetchHandler, type RecordedRequest } from '../test/chatHarness.js'
import { ExtensionsPage } from './ExtensionsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const SKILLS: Skill[] = [
  { id: 'authoring-mcp-plugins', name: 'Authoring MCP plugins', description: 'Wrap an MCP server into a plugin.', enabled: true, source: 'builtin', directory: '/skills/authoring-mcp-plugins' },
  { id: 'deploy-notes', name: 'Deploy notes', description: 'Write release notes after a deploy.', enabled: true, source: 'user', directory: '/skills/deploy-notes' },
  { id: 'team-style', name: 'Team style', description: 'Project writing style guide.', enabled: false, source: 'project', directory: '/skills/team-style' },
]

const SERVERS = [
  { id: 'm-stdio', name: 'filesystem', transport: 'stdio' as const, command: 'npx', enabled: true, status: 'connected' as const },
  { id: 'm-http', name: 'web-fetch', transport: 'http' as const, url: 'https://mcp.example.com', enabled: true, status: 'failed' as const, lastError: 'boom' },
]

interface ExtensionsWorld {
  handler: FetchHandler
  requests: Array<{ method: string; pathname: string; bodyText: string | null }>
  /** Models the backend deletion so refetches stop serving the skill. */
  removeSkill: (id: string) => void
}

function extensionsWorld(options: { failSkillPatch?: boolean } = {}): ExtensionsWorld {
  const requests: ExtensionsWorld['requests'] = []
  const skills = [...SKILLS]
  const handler: FetchHandler = (request) => {
    requests.push({ method: request.method, pathname: request.url.pathname, bodyText: request.bodyText })
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/skills') {
      return jsonResponse(200, { items: skills, nextCursor: null })
    }
    if (request.method === 'PATCH' && pathname.startsWith('/api/v1/skills/')) {
      if (options.failSkillPatch === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as { enabled?: boolean }
      const id = pathname.split('/')[4]
      const current = skills.find((skill) => skill.id === id) ?? skills[0]!
      return jsonResponse(200, { ...current, enabled: body.enabled ?? current.enabled })
    }
    if (request.method === 'GET' && pathname === '/api/v1/mcp/servers') {
      return jsonResponse(200, { items: SERVERS, nextCursor: null })
    }
    if (request.method === 'DELETE' && pathname.startsWith('/api/v1/skills/')) {
      const id = pathname.split('/')[4]!
      if (id === 'authoring-mcp-plugins') {
        return jsonResponse(409, { error: { code: 'SKILL_BUILTIN_CONFLICT', message: 'builtin skills are protected' } })
      }
      removeSkill(id)
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  const removeSkill = (id: string): void => {
    const at = skills.findIndex((skill) => skill.id === id)
    if (at >= 0) skills.splice(at, 1)
  }
  return { handler, requests, removeSkill }
}

/** Settings stub asserting the ?server= deep link the overview produces. */
function SettingsStub(): ReactNode {
  const params = useParams({ strict: false })
  const search = useSearch({ strict: false })
  const raw = (search as Record<string, unknown>).server
  return (
    <div
      data-testid="settings-stub"
      data-section={typeof params.section === 'string' ? params.section : ''}
      data-server={typeof raw === 'string' ? raw : ''}
    />
  )
}

function renderExtensions(handler: FetchHandler): RecordedRequest[] {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const extensionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/extensions',
    component: () => <ExtensionsPage />,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: SettingsStub,
  })
  rootRoute.addChildren([extensionsRoute, settingsRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/extensions'] }),
  })
  const providers = (children: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>{children}</ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  render(providers(<RouterProvider router={router} />))
  return fake.requests
}

describe('ExtensionsPage (F4.6)', () => {
  it('lists skills and MCP servers with sources and status', async () => {
    renderExtensions(extensionsWorld().handler)
    expect(await screen.findByText('Deploy notes')).toBeTruthy()
    expect(screen.getByText('Authoring MCP plugins')).toBeTruthy()
    expect(screen.getByText('内置')).toBeTruthy()
    expect(screen.getByText('本地')).toBeTruthy()
    expect(screen.getByText('项目')).toBeTruthy()
    expect(screen.getByText('filesystem')).toBeTruthy()
    expect(screen.getByText('已连接')).toBeTruthy()
    expect(screen.getByText('连接失败')).toBeTruthy()
  })

  it('PATCHes /skills/:id when a skill toggle flips, optimistically', async () => {
    const gates: Array<(response: Response) => void> = []
    const world = extensionsWorld()
    const originalHandler = world.handler
    const requests: ExtensionsWorld['requests'] = []
    const handler: FetchHandler = (request) => {
      requests.push({ method: request.method, pathname: request.url.pathname, bodyText: request.bodyText })
      if (request.method === 'PATCH' && request.url.pathname.startsWith('/api/v1/skills/')) {
        // Hold the PATCH in flight so the flip provably happens before the
        // response — the optimistic update, not a confirmation re-render.
        return new Promise<Response>((resolve) => {
          gates.push(resolve)
        })
      }
      return originalHandler(request)
    }
    renderExtensions(handler)
    const toggle = await screen.findByRole('switch', { name: '启用或停用 Deploy notes' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
    })
    const patch = requests.find((request) => request.method === 'PATCH')
    expect(patch?.pathname).toBe('/api/v1/skills/deploy-notes')
    expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: false })
    gates[0]?.(jsonResponse(200, { ...SKILLS[1]!, enabled: false }))
  })

  it('rolls a failed skill toggle back and toasts', async () => {
    renderExtensions(extensionsWorld({ failSkillPatch: true }).handler)
    const toggle = await screen.findByRole('switch', { name: '启用或停用 Deploy notes' })
    fireEvent.click(toggle)
    expect(await screen.findByText('启停失败，已恢复原状态。')).toBeTruthy()
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('true')
    })
  })

  it('answers a built-in skill uninstall with the 409 toast (R39 via deleteSkill)', async () => {
    const requests = renderExtensions(extensionsWorld().handler)
    await screen.findByText('Authoring MCP plugins')
    fireEvent.click(screen.getAllByRole('button', { name: '卸载' })[0]!)
    expect(await screen.findByText('内置技能不可卸载')).toBeTruthy()
    const del = requests.find((request) => request.method === 'DELETE')
    expect(del?.url.pathname).toBe('/api/v1/skills/authoring-mcp-plugins')
    await waitFor(() => {
      expect(screen.queryByText('Authoring MCP plugins')).not.toBeNull()
    })
  })

  it('uninstalls a local skill and removes it from the list', async () => {
    const world = extensionsWorld()
    renderExtensions(world.handler)
    await screen.findByText('Deploy notes')
    const uninstallButtons = screen.getAllByRole('button', { name: '卸载' })
    fireEvent.click(uninstallButtons[1]!) // deploy-notes is the second row
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'DELETE' && request.pathname === '/api/v1/skills/deploy-notes')).toBe(true)
    })
    expect(await screen.findByText('已卸载 Deploy notes')).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText('Deploy notes')).toBeNull()
    })
  })

  it('opens an MCP row as the settings detail with the ?server= deep link', async () => {
    renderExtensions(extensionsWorld().handler)
    await screen.findByText('filesystem')
    fireEvent.click(screen.getByRole('button', { name: /filesystem/ }))
    const stub = await screen.findByTestId('settings-stub')
    expect(stub.getAttribute('data-section')).toBe('mcp')
    expect(stub.getAttribute('data-server')).toBe('m-stdio')
  })

  it('the default uninstall path sends DELETE through the client Api and parses the envelope', async () => {
    const world = extensionsWorld()
    const originalHandler = world.handler
    const deletes: URL[] = []
    const handler: FetchHandler = (request) => {
      if (request.method === 'DELETE' && request.url.pathname.startsWith('/api/v1/skills/')) {
        deletes.push(request.url)
        return jsonResponse(409, { error: { code: 'SKILL_BUILTIN_CONFLICT', message: 'protected' } })
      }
      return originalHandler(request)
    }
    renderExtensions(handler)
    await screen.findByText('Deploy notes')
    fireEvent.click(screen.getAllByRole('button', { name: '卸载' })[1]!)
    expect(await screen.findByText('内置技能不可卸载')).toBeTruthy()
    expect(deletes[0]?.pathname).toBe('/api/v1/skills/deploy-notes')
  })
})
