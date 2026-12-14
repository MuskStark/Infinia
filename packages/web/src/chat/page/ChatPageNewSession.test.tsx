/*
 * specs/web R27 acceptance, through the real router (E39–E44; card U12 /
 * R104 moved the entry points into the header「⋯」menu's 新对话 item and the
 * Cmd/Ctrl+N shortcut): the shared reuse-or-create action reuses the newest
 * empty session without a request or creates a real one (POST body exactly
 * {}) and navigates to it, where the header renders the same interactive
 * controls as any session; a second invocation on the empty session never
 * piles up sessions; a failed create only toasts. The old list-bar「＋」,
 * welcome 开始新对话 button and title-band「＋」are gone (R82/R84/R104); the
 * sidebar renders the disabled 添加智能体 placeholder instead.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { createEventPump, jsonResponse, replayPumpConnect, renderChatRoute, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
import { CHAT_SETTINGS, makeSession } from '../../test/chatWorld.js'
import { resetCollapsedProjectsForTests } from '../../sidebar/projectCollapse.js'
import { resetNoProjectGateForTests } from '../../sidebar/projects.js'
import { resetPreviewStoreForTests } from '../layout/previewStore.js'
import { resetWorkspacePanelStoreForTests } from '../layout/workspacePanel.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis.ResizeObserver, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  // The「⋯」dropdown (Radix) needs the same jsdom pointer-capture shims the
  // header harness installs.
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = (): boolean => false
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = (): void => {}
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = (): void => {}
  }
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetWorkspacePanelStoreForTests()
  resetPreviewStoreForTests()
  resetSessionViews()
  resetDraftsForTests()
  resetCollapsedProjectsForTests()
  resetNoProjectGateForTests()
})

afterEach(cleanup)

const USED = makeSession({ id: 's_used', title: '修复登录页暗色对比度' })
/** An empty session exactly as POST /sessions leaves it: never active since creation. */
const EMPTY = makeSession({ id: 's_empty', title: '', createdAt: '2026-12-01T08:30:00Z', updatedAt: '2026-12-01T08:30:00Z' })

/**
 * A world that owns a mutable session list: POST /sessions creates a real
 * session (recorded, body asserted by the tests), GET /sessions answers the
 * current list, GET /sessions/:id answers it while it exists. Everything
 * else (settings, workspace, projects) mirrors chatWorld. The P3 project
 * flows (project CRUD, the cascade delete, the no-project failure) live in
 * ChatPageProjectFlows.test.tsx with their own world.
 */
function sessionStoreWorld(initial: Session[]): { handler: FetchHandler; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  let counter = 0
  const sessions = [...initial]
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, CHAT_SETTINGS)
    if (path === '/api/v1/workspace') return jsonResponse(200, { rootPath: '/tmp/ws', name: 'ws' })
    // The header pickers' catalog (R109 first-entry picks read the same
    // sources as any session page).
    if (path === '/api/v1/models') {
      return jsonResponse(200, {
        items: [
          { id: 'm_1', providerId: 'p_1', label: '模型一', contextWindow: 32768, maxOutput: 4096 },
          { id: 'm_2', providerId: 'p_1', label: '模型二', contextWindow: 65536, maxOutput: 4096 },
        ],
        nextCursor: null,
      })
    }
    if (path === '/api/v1/providers') {
      return jsonResponse(200, {
        items: [{ id: 'p_1', providerType: 'openai-compatible', name: '演示提供商', hasApiKey: true }],
        nextCursor: null,
      })
    }
    // R111 (card P3): the shell's band and sidebar read the projects list.
    if (path === '/api/v1/projects' && request.method === 'GET') {
      return jsonResponse(200, { items: [] })
    }
    if (path === '/api/v1/sessions' && request.method === 'GET') {
      return jsonResponse(200, { items: sessions, nextCursor: null })
    }
    if (path === '/api/v1/sessions' && request.method === 'POST') {
      counter += 1
      const body = JSON.parse(request.bodyText ?? '{}') as { projectId?: string }
      const created = makeSession({
        id: `s_new_${counter}`,
        title: '',
        createdAt: '2026-12-01T09:00:00Z',
        updatedAt: '2026-12-01T09:00:00Z',
        projectId: body.projectId ?? null,
      })
      sessions.unshift(created)
      return jsonResponse(201, created)
    }
    const sessionMatch = /^\/api\/v1\/sessions\/([^/]+)$/.exec(path)
    if (sessionMatch !== null && request.method === 'GET') {
      const id = decodeURIComponent(sessionMatch[1] ?? '')
      const found = sessions.find((session) => session.id === id)
      return found === undefined
        ? jsonResponse(404, { error: { code: 'SESSION_NOT_FOUND', message: 'no such session' } })
        : jsonResponse(200, found)
    }
    // The header pickers' PATCH (R109 first-entry picks ride the normal
    // session PATCH discipline): echo the session with the patch applied.
    if (sessionMatch !== null && request.method === 'PATCH') {
      const id = decodeURIComponent(sessionMatch[1] ?? '')
      const found = sessions.find((session) => session.id === id)
      if (found === undefined) {
        return jsonResponse(404, { error: { code: 'SESSION_NOT_FOUND', message: 'no such session' } })
      }
      const patch = JSON.parse(request.bodyText ?? '{}') as Partial<Session>
      const updated: Session = { ...found, ...patch, updatedAt: '2026-12-01T09:01:00Z' }
      sessions[sessions.indexOf(found)] = updated
      return jsonResponse(200, updated)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests }
}

const postsToSessions = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((request) => request.method === 'POST' && request.url.pathname === '/api/v1/sessions')

/**
 * The Cmd/Ctrl+N shortcut (R104): the global listener dispatches the shared
 * reuse-or-create action. jsdom's UA is not mac-like, so the platform Mod is
 * Ctrl; the event is document-level (no text-entry target focused).
 */
const pressNewSessionShortcut = (): void => {
  fireEvent.keyDown(document, { key: 'n', ctrlKey: true, bubbles: true })
}

/** Opens the header「⋯」menu and clicks its 新对话 item (R104 entry point). */
const clickMenuNewConversation = async (): Promise<void> => {
  // Radix dropdown triggers open on keyboard activation like SessionMenu's
  // own harness (a synthetic click does not open it under jsdom).
  fireEvent.keyDown(screen.getByRole('button', { name: '会话菜单' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '新对话' }))
}

describe('new-session action (specs/web R27 via R104 entries)', () => {
  it('E39: the shortcut creates a real session (POST body {}) and navigates to it with interactive pickers', async () => {
    const world = sessionStoreWorld([USED])
    const harness = renderChatRoute('/', { handler: world.handler })
    await screen.findByRole('heading', { name: '新会话' })

    pressNewSessionShortcut()

    await waitFor(() => {
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(1)
      // The body is exactly the empty object: the server applies the defaults.
      expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({})
    })
    // Route change: the new session's detail is fetched and its (empty)
    // title renders as the 新会话 placeholder in the header crumb.
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    expect(screen.getByRole('button', { name: '选择模型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '沙箱级别' })).toBeTruthy()
    await harness.unmount()
  })

  it('E40: a second invocation on the empty session reuses it (no second POST)', async () => {
    const world = sessionStoreWorld([USED])
    const harness = renderChatRoute('/', { handler: world.handler })
    await screen.findByRole('heading', { name: '新会话' })

    pressNewSessionShortcut()
    await waitFor(() => {
      expect(postsToSessions(world.requests)).toHaveLength(1)
    })
    await screen.findByRole('button', { name: '选择模型' })

    pressNewSessionShortcut()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(postsToSessions(world.requests)).toHaveLength(1)
    // Still the same session: the detail query keeps asking for s_new_1.
    expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_2')).toBe(false)
    await harness.unmount()
  })

  it('E41: the action enters the newest empty session from the list without any request', async () => {
    const world = sessionStoreWorld([USED, EMPTY])
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary.
    const harness = renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    await screen.findByRole('heading', { name: '新会话' })

    pressNewSessionShortcut()

    expect(postsToSessions(world.requests)).toHaveLength(0)
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_empty')).toBe(true)
    })
    await screen.findByRole('button', { name: '选择模型' })
    await harness.unmount()
  })

  it('E42: the「⋯」menu 新对话 item on a session with history creates a new one', async () => {
    const world = sessionStoreWorld([USED])
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    await clickMenuNewConversation()

    await waitFor(() => {
      expect(postsToSessions(world.requests)).toHaveLength(1)
    })
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    await harness.unmount()
  })

  it('E43: the shortcut performs the same action from the welcome page (R104 entry, R84 welcome)', async () => {
    const world = sessionStoreWorld([USED])
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary —
    // answer replays with an immediate replay-end (a fresh empty session).
    const harness = renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    await screen.findByRole('heading', { name: '新会话' })
    // The reference welcome content is intact before the shortcut (R84).
    expect(await screen.findByText('今天想做点什么？')).toBeTruthy()

    pressNewSessionShortcut()

    await waitFor(() => {
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({})
    })
    await screen.findByRole('button', { name: '选择模型' })
    await harness.unmount()
  })

  it('E44: a failed create only toasts and stays on the route', async () => {
    const world = sessionStoreWorld([USED])
    const failing: FetchHandler = (request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/sessions') {
        return jsonResponse(500, { error: { code: 'SESSION_CREATE_FAILED', message: 'boom' } })
      }
      return world.handler(request)
    }
    const harness = renderChatRoute('/', { handler: failing })
    await screen.findByRole('heading', { name: '新会话' })

    pressNewSessionShortcut()
    expect(await screen.findByText('创建会话失败，请重试。')).toBeTruthy()
    // No navigation happened: the welcome state is still mounted and no
    // session detail was fetched.
    expect(screen.getByText('今天想做点什么？')).toBeTruthy()
    expect(world.requests.some((request) => request.method === 'GET' && /^\/api\/v1\/sessions\/s_/.test(request.url.pathname))).toBe(false)
    await harness.unmount()
  })

  // R111 (card P3) supersedes E172's 添加智能体 placeholder: the header
  // button is the wired 新建项目 entry (no agents library exists in this
  // repo; the placeholder was retired with the project-driven column).
  it('R111 (sidebar half): the column header carries the wired 新建项目 button and no collapse control', async () => {
    const world = sessionStoreWorld([USED])
    const harness = renderChatRoute('/', { handler: world.handler })
    await screen.findByRole('complementary', { name: '会话列表' })
    const addProject = screen.getByRole('button', { name: '新建项目' })
    expect(addProject.getAttribute('disabled')).toBeNull()
    expect(addProject.getAttribute('data-part')).toBe('sidebar-add-project')
    expect(screen.queryByRole('button', { name: '添加智能体' })).toBeNull()
    expect(screen.queryByRole('button', { name: '折叠会话列表' })).toBeNull()
    await harness.unmount()
  })
})

/*
 * specs/web R109 (card U17, user defect「首次进入界面，模型/工作区等均不可
 * 操作」): the home route boots into a real empty session via the R27
 * reuse-or-create action, so first entry renders the same live header
 * controls as any session — model/sandbox/计划/思考强度 pickers and the「⋯」
 * menu — without requiring a message first. The boot waits for the session
 * list resource, so a reload of `/` re-enters the empty session it already
 * created instead of minting a cascade.
 */
describe('first entry boots into a session (specs/web R109)', () => {
  it('E211: `/` re-enters the newest empty session and renders the live header controls', async () => {
    const world = sessionStoreWorld([USED, EMPTY])
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary.
    const harness = renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })

    // The reuse step: no POST, the route enters the existing empty session.
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_empty')).toBe(true)
    })
    expect(postsToSessions(world.requests)).toHaveLength(0)
    // The same interactive controls a normal session gets (R27), including
    // the 计划 toggle and the「⋯」menu the static entries never had.
    expect(await screen.findByRole('button', { name: '选择模型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '沙箱级别' })).toBeTruthy()
    const plan = screen.getByRole('button', { name: '计划模式' })
    expect(plan.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: '思考强度' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '会话菜单' })).toBeTruthy()
    // The greeting lives inside the empty session now (R84 as revised by
    // R109) — the reference steady state of chat-01-main.png.
    expect(await screen.findByText('今天想做点什么？')).toBeTruthy()
    await harness.unmount()
  })

  it('E212: `/` with no empty session creates one (POST body {}) and lands in it', async () => {
    const world = sessionStoreWorld([USED])
    const harness = renderChatRoute('/', { handler: world.handler })

    await waitFor(() => {
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({})
    })
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    expect(await screen.findByRole('button', { name: '选择模型' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '计划模式' })).toBeTruthy()
    await harness.unmount()
  })

  it('E213: picking a model on first entry PATCHes the booted session', async () => {
    const world = sessionStoreWorld([USED, EMPTY])
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary.
    const harness = renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    await screen.findByRole('button', { name: '选择模型' })

    // Open the model picker panel (card U-E: a dialog, not the old radio
    // menu) and pick 模型二 (m_2) by its option row — the accessible name
    // leads with the provider avatar's label, so the match is not anchored.
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
    fireEvent.click(await screen.findByRole('option', { name: /模型二/ }))

    await waitFor(() => {
      const patches = world.requests.filter(
        (request) => request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_empty',
      )
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]?.bodyText ?? 'x')).toEqual({ model: 'm_2' })
    })
    // The picker reflects the session value (the PATCH echo refreshed it).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('模型二')
    })
    await harness.unmount()
  })

  it('E214: the 计划 toggle on first entry PATCHes the booted session', async () => {
    const world = sessionStoreWorld([USED, EMPTY])
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary.
    const harness = renderChatRoute('/', { handler: world.handler, connect: replayPumpConnect(createEventPump()) })
    await screen.findByRole('button', { name: '计划模式' })

    fireEvent.click(screen.getByRole('button', { name: '计划模式' }))

    await waitFor(() => {
      const patches = world.requests.filter(
        (request) => request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_empty',
      )
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]?.bodyText ?? 'x')).toEqual({ mode: 'plan' })
    })
    const plan = await screen.findByRole('button', { name: '计划模式' })
    expect(plan.getAttribute('aria-pressed')).toBe('true')
    await harness.unmount()
  })

  it('E215: remounting `/` never cascades — the second boot re-enters the created session', async () => {
    const world = sessionStoreWorld([USED])
    const first = renderChatRoute('/', { handler: world.handler })
    await waitFor(() => {
      expect(postsToSessions(world.requests)).toHaveLength(1)
    })
    await screen.findByRole('button', { name: '选择模型' })
    await first.unmount()

    // The reload: a fresh page mount over the same server truth. The reuse
    // step must find s_new_1 — no second POST, no cascade of empties.
    const second = renderChatRoute('/', { handler: world.handler })
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    await screen.findByRole('button', { name: '选择模型' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(postsToSessions(world.requests)).toHaveLength(1)
    expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_2')).toBe(false)
    await second.unmount()
  })
})
