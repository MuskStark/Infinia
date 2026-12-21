/*
 * F3.1 acceptance: the list page renders the three-state list bar with the
 * per-row status dots (E2), filters rows by name (R2), creates an empty
 * workflow through POST /workflows with the start-only skeleton graph, runs
 * the import judgment client-side (E3 not-JSON / E4 version mismatch send no
 * request; E5 unknown-tool lists the tool and node from the 422 details) and
 * instantiates a template with the prefilled name box (E6). Fake fetch Api —
 * no network; the file picker rides a Platform stub.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { Run, Workflow, WorkflowTemplate } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'
import {
  createBrowserPlatform,
  resetPlatform,
  setPlatform,
  type Platform,
} from '@infinia/v2-client'

import { changeAppLanguage, initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { EMPTY_GRAPH, WorkflowsPage } from './WorkflowsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  cleanup()
  resetPlatform()
})

const todayIso = (): string => new Date().toISOString()

function makeRun(overrides: Partial<Run> & { id: string; workflowId: string }): Run {
  return {
    status: 'completed',
    steps: [],
    startedAt: todayIso(),
    ...overrides,
  }
}

const WORKFLOWS: Workflow[] = [
  { id: 'w_1', name: '周报', description: '每周汇总 issue', graph: EMPTY_GRAPH, createdAt: todayIso(), updatedAt: todayIso() },
  { id: 'w_2', name: '巡检', graph: EMPTY_GRAPH, createdAt: todayIso(), updatedAt: todayIso() },
  { id: 'w_3', name: '备份', description: 'nightly 备份', graph: EMPTY_GRAPH, createdAt: todayIso(), updatedAt: todayIso() },
]

const RUN_1 = makeRun({ id: 'r_1', workflowId: 'w_1', status: 'completed' })
const RUN_3 = makeRun({
  id: 'r_3',
  workflowId: 'w_3',
  status: 'failed',
  error: { code: 'STEP_FAILED', message: 'step save: exit 3' },
})

const TEMPLATE: WorkflowTemplate = {
  id: 't_fetch',
  name: '每日抓取',
  description: '抓取数据并写回文件。',
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'fetch', type: 'tool', tool: 'fetch', params: {} },
    ],
    edges: [{ from: 'start', to: 'fetch' }],
  },
}

/** querySelector helpers over the pages' data-part attributes. */
function must(value: Element | null, what: string): HTMLElement {
  if (value === null) throw new Error(`element not found: ${what}`)
  return value as HTMLElement
}
const part = (name: string): HTMLElement =>
  must(document.querySelector(`[data-part="${name}"]`), name)
const queryRow = (id: string): Element | null =>
  document.querySelector(`[data-part="workflow-row"][data-workflow-id="${id}"]`)
const row = (id: string): HTMLElement => must(queryRow(id), `workflow-row ${id}`)
const templateCard = (id: string): HTMLElement =>
  must(document.querySelector(`[data-part="template-card"][data-template-id="${id}"]`), `template ${id}`)
const recentRow = (id: string): Element =>
  must(document.querySelector(`[data-part="recent-run-row"][data-run-id="${id}"]`), `recent row ${id}`)

/** The request records the world keeps (url pathname + body text). */
interface Recorded {
  method: string
  pathname: string
  bodyText: string | null
}

interface ListWorld {
  handler: FetchHandler
  requests: Recorded[]
  importStatus: number
  importDetails: unknown
}

function listWorld(
  options: {
    importStatus?: number
    importDetails?: unknown
    templates?: WorkflowTemplate[]
  } = {},
): ListWorld {
  const workflows = [...WORKFLOWS]
  const templates = options.templates ?? [TEMPLATE]
  const world: ListWorld = {
    handler: () => jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } }),
    requests: [],
    importStatus: options.importStatus ?? 201,
    importDetails: options.importDetails,
  }
  world.handler = (request) => {
    world.requests.push({
      method: request.method,
      pathname: request.url.pathname,
      bodyText: request.bodyText,
    })
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: workflows, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/templates') {
      return jsonResponse(200, { items: templates, nextCursor: null })
    }
    const runsMatch = /^\/api\/v1\/workflows\/([^/]+)\/runs$/.exec(pathname)
    if (request.method === 'GET' && runsMatch !== null) {
      const id = decodeURIComponent(runsMatch[1]!)
      const items = id === 'w_1' ? [RUN_1] : id === 'w_3' ? [RUN_3] : []
      return jsonResponse(200, { items, nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/workflows') {
      const body = JSON.parse(request.bodyText ?? '{}') as { name: string; graph?: unknown }
      const created: Workflow = {
        id: `w_new_${workflows.length + 1}`,
        name: body.name,
        graph: (body.graph ?? EMPTY_GRAPH) as Workflow['graph'],
        createdAt: todayIso(),
        updatedAt: todayIso(),
      }
      workflows.push(created)
      return jsonResponse(201, created)
    }
    if (request.method === 'POST' && pathname === '/api/v1/workflows/import') {
      if (world.importStatus !== 201) {
        return jsonResponse(world.importStatus, {
          error: { code: 'UNPROCESSABLE_WORKFLOW_INVALID', message: 'compile failed', details: world.importDetails },
        })
      }
      const body = JSON.parse(request.bodyText ?? '{}') as { name: string; graph?: unknown }
      const created: Workflow = {
        id: 'w_imported',
        name: body.name,
        graph: (body.graph ?? EMPTY_GRAPH) as Workflow['graph'],
        createdAt: todayIso(),
        updatedAt: todayIso(),
      }
      workflows.push(created)
      return jsonResponse(201, created)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return world
}

/** Detail stub asserting the post-create navigation (E6: 进入其详情页). */
function DetailStub(): ReactNode {
  return <div data-testid="detail-stub" />
}

/** Card E2: create/import/template instantiations land in the builder. */
function BuilderStub(): ReactNode {
  return <div data-testid="builder-stub" />
}

function renderWorkflows(world: ListWorld): Recorded[] {
  const fake = createFakeApi(world.handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const listRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows',
    component: () => <WorkflowsPage />,
  })
  const detailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id',
    component: DetailStub,
  })
  // Card E2: the row click and the 编辑 chip navigate to the builder.
  const builderRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id/builder',
    component: BuilderStub,
  })
  // R105 (card U13): the page header's 定时任务 entry lands here.
  const schedulesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/schedules',
    component: () => <div data-testid="schedules-stub" />,
  })
  rootRoute.addChildren([listRoute, detailRoute, builderRoute, schedulesRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/workflows'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <RouterProvider router={router} />
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
  return world.requests
}

function stubPlatformWithFile(file: File): void {
  const base = createBrowserPlatform()
  const stub: Platform = { ...base, pickFiles: async () => [file] }
  setPlatform(stub)
}

const IPK_DOCUMENT = {
  kind: 'infinia-workflow',
  specVersion: 1,
  name: '导入的工作流',
  graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
}

describe('WorkflowsPage (F3.1)', () => {
  it('carries the 定时任务 header entry to the schedules page (R105, card U13)', async () => {
    renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    const link = part('schedules-link')
    expect(link.getAttribute('href')).toBe('/schedules')
    expect(link.textContent).toContain('定时任务')
    fireEvent.click(link)
    await waitFor(() => {
      expect(document.querySelector('[data-testid="schedules-stub"]')).not.toBeNull()
    })
  })

  it('renders the list rows with status dots and the description placeholder (E2)', async () => {
    renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    expect(row('w_1').querySelector('[data-tone="completed"]')).toBeTruthy()
    const neverRow = row('w_2')
    expect(neverRow.querySelector('[data-tone="never"]')).toBeTruthy()
    // 巡检 has no description: the R1 placeholder.
    expect(neverRow.textContent).toContain('—')
    expect(row('w_3').querySelector('[data-tone="failed"]')).toBeTruthy()
    // The recent-runs table lists the two workflows that ran.
    expect(screen.getByText('最近运行')).toBeTruthy()
    expect(recentRow('r_1')).toBeTruthy()
    expect(recentRow('r_3')).toBeTruthy()
  })

  it('filters the list bar rows by name (R2)', async () => {
    renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    fireEvent.change(screen.getByLabelText('搜索工作流'), { target: { value: '巡' } })
    expect(queryRow('w_2')).not.toBeNull()
    expect(queryRow('w_1')).toBeNull()
    expect(queryRow('w_3')).toBeNull()
  })

  it('creates an empty workflow through POST /workflows with the start-only skeleton', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    fireEvent.click(screen.getAllByRole('button', { name: '新建空工作流' })[0]!)
    const nameInput = await waitFor(() => part('workflow-create-name'))
    fireEvent.change(nameInput, { target: { value: '周报整理' } })
    fireEvent.click(part('workflow-create-confirm'))
    await screen.findByTestId('builder-stub')
    const post = requests.find((request) => request.method === 'POST' && request.pathname === '/api/v1/workflows')
    expect(post?.pathname).toBe('/api/v1/workflows')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({ name: '周报整理', graph: EMPTY_GRAPH })
  })

  it('blocks an empty name without a request', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    fireEvent.click(screen.getAllByRole('button', { name: '新建空工作流' })[0]!)
    await waitFor(() => {
      expect(document.querySelector('[data-part="workflow-create-name"]')).not.toBeNull()
    })
    fireEvent.click(part('workflow-create-confirm'))
    await waitFor(() => {
      expect(document.querySelector('[data-part="workflow-create-name-error"]')).not.toBeNull()
    })
    expect(requests.some((request) => request.method === 'POST')).toBe(false)
  })

  it('imports a valid .ipk document through POST /workflows/import', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    stubPlatformWithFile(new File([JSON.stringify(IPK_DOCUMENT)], 'w.ipk'))
    fireEvent.click(screen.getByRole('button', { name: '导入 .ipk' }))
    expect(await screen.findByText('已导入 导入的工作流')).toBeTruthy()
    const post = requests.find((request) => request.method === 'POST' && request.pathname === '/api/v1/workflows/import')
    const body = JSON.parse(post?.bodyText ?? '{}') as { name?: string; kind?: string; graph?: unknown }
    expect(body.name).toBe('导入的工作流')
    expect(body.kind).toBe('infinia-workflow')
    expect(body.graph).toEqual(IPK_DOCUMENT.graph)
  })

  it('rejects a non-JSON file locally without a request (E3)', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    stubPlatformWithFile(new File(['name: 周报'], 'w.ipk'))
    fireEvent.click(screen.getByRole('button', { name: '导入 .ipk' }))
    expect(await screen.findByText('导入失败：文件不是 JSON')).toBeTruthy()
    expect(requests.some((request) => request.pathname === '/api/v1/workflows/import')).toBe(false)
  })

  it('rejects a version-mismatched document without a request (E4)', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    const document = { ...IPK_DOCUMENT, specVersion: 2 }
    stubPlatformWithFile(new File([JSON.stringify(document)], 'w.ipk'))
    fireEvent.click(screen.getByRole('button', { name: '导入 .ipk' }))
    expect(await screen.findByText('导入失败：版本不符（检测到 specVersion 2）')).toBeTruthy()
    expect(requests.some((request) => request.pathname === '/api/v1/workflows/import')).toBe(false)
  })

  it('reports missing tools from the 422 diagnostics (E5)', async () => {
    const world = listWorld({
      importStatus: 422,
      importDetails: { errors: [{ code: 'UNKNOWN_TOOL', tool: 'ghost-tool', node: 'n2' }] },
    })
    renderWorkflows(world)
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    stubPlatformWithFile(new File([JSON.stringify(IPK_DOCUMENT)], 'w.ipk'))
    fireEvent.click(screen.getByRole('button', { name: '导入 .ipk' }))
    expect(await screen.findByText('导入失败：缺工具 ghost-tool（节点 n2）')).toBeTruthy()
    expect(screen.queryByTestId('builder-stub')).toBeNull()
    expect(
      world.requests.some((request) => request.method === 'POST' && request.pathname === '/api/v1/workflows/import'),
    ).toBe(true)
  })

  it('instantiates a template with the prefilled name box (E6)', async () => {
    const requests = renderWorkflows(listWorld())
    await waitFor(() => {
      expect(queryRow('w_1')).not.toBeNull()
    })
    expect(templateCard('t_fetch').textContent).toContain('每日抓取')
    fireEvent.click(screen.getByRole('button', { name: '使用' }))
    const nameInput = await waitFor(() => part('workflow-create-name')) as HTMLInputElement
    expect(nameInput.value).toBe('每日抓取')
    fireEvent.click(part('workflow-create-confirm'))
    await screen.findByTestId('builder-stub')
    const post = requests.find((request) => request.method === 'POST' && request.pathname === '/api/v1/workflows')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({ name: '每日抓取', graph: TEMPLATE.graph })
  })
})

/** The three shipped templates as the server serves them (English copy). */
const SERVER_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'tpl-summarize-file',
    name: 'Summarize a file',
    description: 'Reads one input file and writes summary.md with a header and the full content (two-step result passing).',
    graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
  },
  {
    id: 'tpl-route-by-mode',
    name: 'Strict or quick report',
    description: 'Reads a file and branches on the input mode: strict writes strict-report.md, anything else writes quick-note.md.',
    graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
  },
  {
    id: 'tpl-fan-in-digest',
    name: 'Three-file digest',
    description: 'Reads a.txt, b.txt and c.txt concurrently and joins all three contents into digest.md (multi-branch fan-in).',
    graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
  },
]

describe('workflow template i18n (specs/web R29)', () => {
  it('renders the built-in template titles and descriptions in zh (E48)', async () => {
    renderWorkflows(listWorld({ templates: SERVER_TEMPLATES }))
    await waitFor(() => {
      expect(templateCard('tpl-summarize-file')).not.toBeNull()
    })
    expect(templateCard('tpl-summarize-file').textContent).toContain('总结一个文件')
    expect(templateCard('tpl-route-by-mode').textContent).toContain('严格模式或快速报告')
    expect(templateCard('tpl-fan-in-digest').textContent).toContain('三文件摘要')
    expect(templateCard('tpl-summarize-file').textContent).toContain('读取一个输入文件')
    expect(templateCard('tpl-route-by-mode').textContent).toContain('按输入模式分支')
    expect(templateCard('tpl-fan-in-digest').textContent).toContain('并发读取')
    expect(templateCard('tpl-summarize-file').textContent).not.toContain('Summarize a file')
    // 使用 prefills the localized name (R29).
    fireEvent.click(within(templateCard('tpl-summarize-file')).getByRole('button', { name: '使用' }))
    const nameInput = await waitFor(() => part('workflow-create-name')) as HTMLInputElement
    expect(nameInput.value).toBe('总结一个文件')
  })

  it('keeps the English originals under en and falls back to server text for unknown ids (E48)', async () => {
    await changeAppLanguage('en')
    try {
      renderWorkflows(listWorld({ templates: [...SERVER_TEMPLATES, TEMPLATE] }))
      await waitFor(() => {
        expect(templateCard('tpl-summarize-file')).not.toBeNull()
      })
      expect(templateCard('tpl-summarize-file').textContent).toContain('Summarize a file')
      expect(templateCard('tpl-route-by-mode').textContent).toContain('Strict or quick report')
      expect(templateCard('tpl-fan-in-digest').textContent).toContain('Three-file digest')
      // Unknown template id: the server name/description pass through.
      expect(templateCard('t_fetch').textContent).toContain('每日抓取')
    } finally {
      await changeAppLanguage('zh')
    }
  })
})
