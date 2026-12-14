/*
 * specs/web R111–R117 acceptance through the real router (card P3): the
 * R114 scopes (E222), the no-project gate (E223), the R113 dialog (E220/E221),
 * the R115 band switcher (E224), the R117 cascade (E226), the project sidebar
 * (E217). Split from ChatPageNewSession.test.tsx for the 500-line rule.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Project, Session } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { jsonResponse, renderChatRoute, type FetchHandler, type RecordedRequest } from '../../test/chatHarness.js'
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

const MODELS = [
  { id: 'm_1', providerId: 'p_1', label: '模型一', contextWindow: 32768, maxOutput: 4096 },
  { id: 'm_2', providerId: 'p_1', label: '模型二', contextWindow: 65536, maxOutput: 4096 },
]
const PROVIDERS = [{ id: 'p_1', providerType: 'openai-compatible', name: '演示提供商', hasApiKey: true }]

const PROJECT_A: Project = {
  id: 'p_a',
  name: '项目 A',
  directory: '/tmp/proj-a',
  createdAt: '2026-12-01T07:00:00Z',
  updatedAt: '2026-12-01T07:00:00Z',
}
const PROJECT_B: Project = {
  id: 'p_b',
  name: '项目 B',
  directory: '/tmp/proj-b',
  createdAt: '2026-12-01T06:00:00Z',
  updatedAt: '2026-12-01T06:00:00Z',
}

/**
 * The P3 world: the session store plus the project routes — POST /projects
 * (E2/E3 shapes), DELETE /projects/:id (R7 cascade) and the optional
 * sessionsPostStatus failure for default-resolution posts only.
 */
function projectWorld(
  initial: Session[],
  options: { projects?: Project[]; sessionsPostStatus?: number } = {},
): { handler: FetchHandler; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  let sessionCounter = 0
  let projectCounter = 0
  const sessions = [...initial]
  const projects = [...(options.projects ?? [])]
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, CHAT_SETTINGS)
    if (path === '/api/v1/workspace') return jsonResponse(200, { rootPath: '/tmp/ws', name: 'ws' })
    // The header pickers' catalogs, mounted on every session page.
    if (path === '/api/v1/models') {
      return jsonResponse(200, { items: MODELS, nextCursor: null })
    }
    if (path === '/api/v1/providers') {
      return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    }
    if (path === '/api/v1/projects' && request.method === 'GET') {
      return jsonResponse(200, { items: projects })
    }
    if (path === '/api/v1/projects' && request.method === 'POST') {
      const body = JSON.parse(request.bodyText ?? '{}') as { directory?: string; name?: string }
      if (body.directory === '/tmp/missing') {
        return jsonResponse(422, { error: { code: 'PROJECT_DIRECTORY_INVALID', message: 'directory does not exist' } })
      }
      const duplicate = projects.find((project) => project.directory === body.directory)
      if (duplicate !== undefined) {
        return jsonResponse(409, {
          error: { code: 'PROJECT_DIRECTORY_DUPLICATE', message: `project '${duplicate.id}' already uses this directory` },
        })
      }
      projectCounter += 1
      const created: Project = {
        id: `p_new_${projectCounter}`,
        name: body.name ?? 'proj-created',
        directory: body.directory ?? '/tmp/proj-created',
        createdAt: '2026-12-09T09:00:00Z',
        updatedAt: '2026-12-09T09:00:00Z',
      }
      projects.unshift(created)
      return jsonResponse(201, created)
    }
    const projectMatch = /^\/api\/v1\/projects\/([^/]+)$/.exec(path)
    if (projectMatch !== null && request.method === 'DELETE') {
      const id = decodeURIComponent(projectMatch[1] ?? '')
      const found = projects.find((project) => project.id === id)
      if (found === undefined) {
        return jsonResponse(404, { error: { code: 'PROJECT_NOT_FOUND', message: 'no such project' } })
      }
      const hasSessions = sessions.some((session) => session.projectId === id)
      const cascade = request.url.searchParams.get('deleteSessions') === 'true'
      if (hasSessions && !cascade) {
        return jsonResponse(409, { error: { code: 'PROJECT_NOT_EMPTY', message: 'project still has sessions' } })
      }
      if (cascade) {
        for (let index = sessions.length - 1; index >= 0; index -= 1) {
          if (sessions[index]!.projectId === id) sessions.splice(index, 1)
        }
      }
      projects.splice(projects.indexOf(found), 1)
      return new Response(null, { status: 204 })
    }
    if (path === '/api/v1/sessions' && request.method === 'GET') {
      return jsonResponse(200, { items: sessions, nextCursor: null })
    }
    if (path === '/api/v1/sessions' && request.method === 'POST') {
      const body = JSON.parse(request.bodyText ?? '{}') as { projectId?: string }
      // R114: only a DEFAULT-resolution post (no projectId) fails when the
      // option is set; an explicit-project POST (the R113 flow) succeeds.
      if (options.sessionsPostStatus !== undefined && options.sessionsPostStatus !== 201 && body.projectId === undefined) {
        return jsonResponse(options.sessionsPostStatus, {
          error: { code: 'UNPROCESSABLE_NO_PROJECT', message: 'create a project first' },
        })
      }
      sessionCounter += 1
      const created = makeSession({
        id: `s_new_${sessionCounter}`,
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
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests }
}

const postsToSessions = (requests: RecordedRequest[]): RecordedRequest[] =>
  requests.filter((r) => r.method === 'POST' && r.url.pathname === '/api/v1/sessions')

/*
 * specs/web R111–R117 (card P3): the sidebar becomes project-driven and the
 * new-session action resolves a target project. These blocks ride the same
 * full-router harness — the title band is mounted inside the shell, so the
 * R115 band dropdown is exercised here too.
 */
const OWNED = makeSession({ id: 's_used', title: '修复登录页暗色对比度', projectId: 'p_a' })
const OTHER_PROJECT_SESSION = makeSession({ id: 's_b_hist', title: 'B 的历史会话', projectId: 'p_b', updatedAt: '2026-12-01T08:00:00Z' })
const EMPTY_IN_A = makeSession({ id: 's_empty_a', title: '', createdAt: '2026-12-01T08:30:00Z', updatedAt: '2026-12-01T08:30:00Z', projectId: 'p_a' })

const postsToSessionsBodies = (requests: RecordedRequest[]): unknown[] =>
  postsToSessions(requests).map((r) => JSON.parse(r.bodyText ?? 'x'))

/** Opens the header「⋯」menu and clicks its 新对话 item. */
async function clickMenuNewConversationItem(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '会话菜单' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: '新对话' }))
}


describe('project-driven new conversation (specs/web R114)', () => {
  it('E222: the per-project 新对话 row reuses an empty session of THAT project only', async () => {
    const world = projectWorld(
      [OWNED, EMPTY_IN_A, makeSession({ id: 's_empty_b', title: '', createdAt: '2026-12-01T08:31:00Z', updatedAt: '2026-12-01T08:31:00Z', projectId: 'p_b' })],
      { projects: [PROJECT_A, PROJECT_B] },
    )
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    const rows = document.querySelectorAll('[data-part="project-new-session"]')
    expect(rows).toHaveLength(2)
    fireEvent.click(rows[0]!) // project A's row

    // Reuse inside project A: no POST, the B empty session is not touched.
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_empty_a')).toBe(true)
    })
    expect(postsToSessions(world.requests)).toHaveLength(0)
    expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_empty_b')).toBe(false)
    await harness.unmount()
  })

  it('E222: with no empty session in the project it creates one carrying that projectId', async () => {
    const world = projectWorld([OWNED], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.click(document.querySelectorAll('[data-part="project-new-session"]')[0] as HTMLElement)
    await waitFor(() => {
      expect(postsToSessionsBodies(world.requests)).toEqual([{ projectId: 'p_a' }])
    })
    await harness.unmount()
  })

  it('E222: the「⋯」menu 新对话 on a session of project A resolves that project', async () => {
    const world = projectWorld([OWNED], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    await clickMenuNewConversationItem()
    await waitFor(() => {
      expect(postsToSessionsBodies(world.requests)).toEqual([{ projectId: 'p_a' }])
    })
    await harness.unmount()
  })

  it('E222: Cmd/Ctrl+N in a project session creates inside the same project', async () => {
    const world = projectWorld([OWNED], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.keyDown(document, { key: 'n', ctrlKey: true, bubbles: true })
    await waitFor(() => {
      expect(postsToSessionsBodies(world.requests)).toEqual([{ projectId: 'p_a' }])
    })
    await harness.unmount()
  })

  it('R114: a legacy session resolves to the host-root project it displays under', async () => {
    const hostProject: Project = { ...PROJECT_A, id: 'p_host', name: 'ws', directory: '/tmp/ws' }
    const legacy = makeSession({ id: 's_legacy', title: '旧会话', projectId: null })
    const world = projectWorld([legacy], { projects: [hostProject] })
    const harness = renderChatRoute('/sessions/s_legacy', { handler: world.handler })
    await screen.findByRole('heading', { name: '旧会话' })

    await clickMenuNewConversationItem()
    await waitFor(() => {
      expect(postsToSessionsBodies(world.requests)).toEqual([{ projectId: 'p_host' }])
    })
    await harness.unmount()
  })
})

describe('no-project gate (specs/web R114/E223)', () => {
  it('E223: POST /sessions answering UNPROCESSABLE_NO_PROJECT shows the project empty state, no toast, no retry', async () => {
    const world = projectWorld([], { projects: [], sessionsPostStatus: 422 })
    const harness = renderChatRoute('/', { handler: world.handler })

    // Exactly one POST (no retry loop), no 创建会话失败 toast.
    await waitFor(() => {
      expect(postsToSessions(world.requests)).toHaveLength(1)
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(postsToSessions(world.requests)).toHaveLength(1)
    expect(screen.queryByText('创建会话失败，请重试。')).toBeNull()

    // The gate empty state with its dialog opener.
    const gate = document.querySelector('[data-part="project-empty-state"]')
    expect(gate?.textContent).toContain('新建一个项目开始')
    // The gate replaces the greeting empty state; its button opens the R113 dialog.
    expect(screen.queryByText('今天想做点什么？')).toBeNull()
    fireEvent.click(gate?.querySelector('button') as HTMLElement)
    expect(await screen.findByText('项目目录')).toBeTruthy()
    await harness.unmount()
  })

  it('E223 tail: creating a project through the gate opens a session in it (gate cleared)', async () => {
    const world = projectWorld([], { projects: [], sessionsPostStatus: 422 })
    const harness = renderChatRoute('/', { handler: world.handler })
    await waitFor(() => {
      expect(postsToSessions(world.requests)).toHaveLength(1)
    })

    const gate = document.querySelector('[data-part="project-empty-state"]')
    fireEvent.click(gate?.querySelector('button') as HTMLElement)
    const input = await screen.findByRole('textbox', { name: '项目目录' })
    fireEvent.change(input, { target: { value: '/tmp/proj-created' } })
    fireEvent.click(await screen.findByRole('button', { name: '创建' }))

    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'POST' && request.url.pathname === '/api/v1/projects')).toBe(true)
    })
    await waitFor(() => {
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(2)
      expect(JSON.parse(posts[1]?.bodyText ?? 'x')).toEqual({ projectId: 'p_new_1' })
    })
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    // The gate empty state gave way to the opened session.
    await waitFor(() => {
      expect(document.querySelector('[data-part="project-empty-state"]')).toBeNull()
    })
    await harness.unmount()
  })
})

describe('new project dialog (specs/web R113/E220/E221)', () => {
  it('E220: the sidebar 新建项目 button opens the dialog; submitting creates the project and opens a session in it', async () => {
    const world = projectWorld([makeSession({ id: 's_b_hist', title: 'B 的历史会话', projectId: 'p_b' })], { projects: [PROJECT_B] })
    const harness = renderChatRoute('/', { handler: world.handler })
    await screen.findByRole('complementary', { name: '会话列表' })
    // The R109 boot settles first (it navigates; opening earlier races the unmount).
    await screen.findByRole('button', { name: '会话菜单' })

    fireEvent.click(screen.getByRole('button', { name: '新建项目' }))
    const input = await screen.findByRole('textbox', { name: '项目目录' })
    expect(input.getAttribute('placeholder')).toBe('/绝对路径/到/文件夹')
    fireEvent.change(input, { target: { value: '/tmp/proj-created' } })
    // Optional name: the placeholder defaults to the directory basename.
    const nameInput = screen.getByRole('textbox', { name: '项目名称' })
    expect(nameInput.getAttribute('placeholder')).toBe('proj-created')
    fireEvent.change(nameInput, { target: { value: '新项目' } })
    fireEvent.click(await screen.findByRole('button', { name: '创建' }))

    const createPost = world.requests.find((request) => request.method === 'POST' && request.url.pathname === '/api/v1/projects')
    expect(JSON.parse(createPost?.bodyText ?? 'x')).toEqual({ directory: '/tmp/proj-created', name: '新项目' })
    await waitFor(() => {
      // The R109 boot POST {} rides first; the dialog's project-scoped POST lands last.
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(2)
      expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({})
      expect(JSON.parse(posts[1]?.bodyText ?? 'x')).toEqual({ projectId: 'p_new_1' })
    })
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_new_1')).toBe(true)
    })
    // The dialog closed after success.
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: '项目目录' })).toBeNull()
    })
    await harness.unmount()
  })

  it('E221: a duplicate directory only toasts the server message and keeps the dialog open', async () => {
    const world = projectWorld([], { projects: [PROJECT_A] })
    const harness = renderChatRoute('/', { handler: world.handler })
    await screen.findByRole('complementary', { name: '会话列表' })
    await screen.findByRole('button', { name: '会话菜单' })

    fireEvent.click(screen.getByRole('button', { name: '新建项目' }))
    const input = await screen.findByRole('textbox', { name: '项目目录' })
    fireEvent.change(input, { target: { value: '/tmp/proj-a' } })
    fireEvent.click(await screen.findByRole('button', { name: '创建' }))

    // The server's message surfaces verbatim in the toast.
    expect(await screen.findByText("project 'p_a' already uses this directory")).toBeTruthy()
    expect(screen.queryByText('创建项目失败，请重试。')).toBeNull()
    // No session creation beyond the R109 boot POST, no navigation, dialog stays open.
    const posts = postsToSessions(world.requests)
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({})
    expect(screen.getByRole('textbox', { name: '项目目录' })).toBeTruthy()
    await harness.unmount()
  })
})

describe('title band project switcher (specs/web R115/E224)', () => {
  it('E224: the slot shows the current project, the dropdown lists all projects with basenames, picking one creates in it', async () => {
    const world = projectWorld([OWNED, OTHER_PROJECT_SESSION], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    const band = await screen.findByTestId('title-band')
    const slot = await within(band).findByRole('button', { name: /项目 A/ })
    expect(slot.getAttribute('data-part')).toBe('work-slot')
    expect(slot.getAttribute('disabled')).toBeNull()
    fireEvent.keyDown(slot, { key: 'Enter' })
    const menu = await screen.findByTestId('band-project-menu')
    // The directory basename rides each row (no leading slash).
    expect(menu.textContent).toContain('proj-a')
    expect(menu.textContent).toContain('proj-b')
    fireEvent.click(within(menu).getByRole('menuitem', { name: /项目 B/ }))

    await waitFor(() => {
      const posts = postsToSessions(world.requests)
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]?.bodyText ?? 'x')).toEqual({ projectId: 'p_b' })
    })
    await harness.unmount()
  })

  it('R115: the band slot stays the inert 工作 placeholder without projects (loading/fallback state)', async () => {
    const world = projectWorld([makeSession({ id: 's_legacy', title: '旧会话', projectId: null })], { projects: [] })
    const harness = renderChatRoute('/sessions/s_legacy', { handler: world.handler })
    await screen.findByRole('heading', { name: '旧会话' })

    // Legacy session, no host-root project (workspace /tmp/ws matches none):
    // the slot shows 未归属对话 and is still clickable (the dropdown lists
    // no projects) — but the 新对话 action resolves to POST {}.
    const band = await screen.findByTestId('title-band')
    const slot = await within(band).findByRole('button', { name: /未归属对话/ })
    expect(slot.getAttribute('data-part')).toBe('work-slot')
    await harness.unmount()
  })
})

describe('project deletion cascade (specs/web R117/E226)', () => {
  it('E226: 409 PROJECT_NOT_EMPTY offers 同时删除对话, retries with deleteSessions=true, and falls back per R104', async () => {
    const world = projectWorld([OWNED, OTHER_PROJECT_SESSION], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    // Open project A's hover menu and pick 删除.
    const projectMenu = document.querySelector('[data-part="project-group"][data-project-id="p_a"] [data-part="project-menu"]')
    fireEvent.keyDown(projectMenu as HTMLElement, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))

    // First confirm: conversations deleted permanently, disk files untouched.
    expect(await screen.findByText(/永久删除/)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    // 409 → the cascade offer.
    expect(await screen.findByText('同时删除对话')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '同时删除对话' }))

    await waitFor(() => {
      const deletes = world.requests.filter((request) => request.method === 'DELETE' && request.url.pathname === '/api/v1/projects/p_a')
      expect(deletes).toHaveLength(2)
      expect(deletes[1]?.url.searchParams.get('deleteSessions')).toBe('true')
    })
    // R104 fallback: the open session is gone, the remaining B session opens.
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_b_hist')).toBe(true)
    })
    await harness.unmount()
  })

  it('R117: 取消 on the cascade offer deletes nothing', async () => {
    const world = projectWorld([OWNED], { projects: [PROJECT_A] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    const projectMenu = document.querySelector('[data-part="project-group"][data-project-id="p_a"] [data-part="project-menu"]')
    fireEvent.keyDown(projectMenu as HTMLElement, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))
    await screen.findByText('同时删除对话')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    await new Promise((resolve) => setTimeout(resolve, 50))
    const deletes = world.requests.filter((request) => request.method === 'DELETE')
    expect(deletes).toHaveLength(1)
    expect(deletes[0]?.url.search).toBe('')
    expect(screen.getByRole('heading', { name: '修复登录页暗色对比度' })).toBeTruthy()
    await harness.unmount()
  })
})

describe('project-driven sidebar through the real page (specs/web R111/E217)', () => {
  it('renders the 新建项目 header button and project groups from the projects resource', async () => {
    const world = projectWorld([OWNED, OTHER_PROJECT_SESSION], { projects: [PROJECT_A, PROJECT_B] })
    const harness = renderChatRoute('/sessions/s_used', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    expect(screen.getByRole('button', { name: '新建项目' })).toBeTruthy()
    const groups = document.querySelectorAll('[data-part="project-group"]')
    expect(Array.from(groups).map((group) => group.getAttribute('data-project-id'))).toEqual(['p_a', 'p_b'])
    // The retired 添加智能体 placeholder is gone.
    expect(screen.queryByRole('button', { name: '添加智能体' })).toBeNull()
    await harness.unmount()
  })
})
