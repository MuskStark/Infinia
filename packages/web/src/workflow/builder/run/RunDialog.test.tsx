/*
 * Builder test-run dialog acceptance (card E4): the dialog shows the start
 * node's fields (shared RunFormFields), the permission select with the three
 * sandbox levels defaulting to Workspace write, the live required-fields
 * alert that disables Start run, and an accepted submit POSTs the built
 * payload and hands the 202 run id to onStarted. The advanced JSON input
 * overrides the field values; invalid JSON blocks the start. Fake fetch Api
 * and a stub Platform — no network, no real picker.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import i18next from 'i18next'
import type { Platform } from '@infinia/v2-client'
import type { Run, Workflow } from '@infinia/v2-protocol'
import { DialogHost } from '@infinia/v2-ui'

import { initI18n } from '../../../i18n/index.js'
import builderRunZh from '../../../i18n/locales/segments/workflowBuilderRun-zh.js'
import { PlatformProvider } from '../../../platform/PlatformProvider.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../../test/chatHarness.js'
import RunDialog from './RunDialog.js'
import type { BuilderContext } from '../contracts.js'

beforeAll(async () => {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
  await initI18n()
  // The builder segments merge through E2's aggregator; registering the pair
  // here keeps the dialog's copy available in either integration state.
  i18next.addResourceBundle('zh', 'translation', builderRunZh, true, true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const WORKFLOW_BASE = { createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' } as const

const RUN_202: Run = {
  id: 'r_9',
  workflowId: 'w_1',
  status: 'running',
  steps: [],
  startedAt: '2026-12-03T10:00:00Z',
}

const WORKFLOW: Workflow = {
  id: 'w_1',
  name: '发布前检查',
  graph: {
    nodes: [
      {
        id: 'start',
        type: 'start',
        inputs: [
          { id: 'path', type: 'string', label: '文件', required: true },
          { id: 'limit', type: 'number', label: '上限' },
        ],
      },
      { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '核对版本号' },
      { id: 'pack', type: 'llm', prompt: '总结' },
    ],
    edges: [],
  },
  ...WORKFLOW_BASE,
}

const DOC = { name: WORKFLOW.name, graph: WORKFLOW.graph }

function platformStub(): Platform {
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
  }
}

interface DialogWorld {
  requests: RecordedRequest[]
  onStarted: (runId: string) => void
  onClose: () => void
}

function mountDialog(onRun?: (request: RecordedRequest) => Response): DialogWorld {
  const handler = onRun ?? ((request) => {
    if (request.method === 'POST' && request.url.pathname === '/api/v1/workflows/w_1/runs') {
      return jsonResponse(202, RUN_202)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const fake = createFakeApi(handler)
  const ctx: BuilderContext = {
    api: fake.api,
    catalog: [],
    validation: { valid: true, errors: [] },
    runStates: new Map(),
  }
  const onStarted = vi.fn<(runId: string) => void>()
  const onClose = vi.fn<() => void>()
  const tree: ReactNode = (
    <PlatformProvider platform={platformStub()}>
      <DialogHost>
        <RunDialog ctx={ctx} workflow={WORKFLOW} doc={DOC} onStarted={onStarted} onClose={onClose} />
      </DialogHost>
    </PlatformProvider>
  )
  render(tree)
  return { requests: fake.requests, onStarted, onClose }
}

describe('RunDialog (E4)', () => {
  it('shows the start node fields, the play-icon title and the workflow · nodes subtitle', () => {
    mountDialog()
    expect(screen.getByText('测试运行')).toBeTruthy()
    expect(screen.getByText('发布前检查 · 3 个节点')).toBeTruthy()
    expect(screen.getByLabelText('文件')).toBeTruthy()
    expect(screen.getByLabelText('上限')).toBeTruthy()
    expect(screen.getByText('这些输入仅用于本次手动运行。')).toBeTruthy()
  })

  it('offers the three permission levels, defaulting to Workspace write', () => {
    mountDialog()
    const select = screen.getByLabelText('权限模式') as HTMLSelectElement
    expect(select.value).toBe('workspace-write')
    expect(select.options.length).toBe(3)
    expect(select.options[0]?.textContent).toBe('只读')
    expect(select.options[1]?.textContent).toBe('工作区可写')
    expect(select.options[2]?.textContent).toBe('完全访问')
  })

  it('alerts the missing required fields and keeps Start run disabled', () => {
    mountDialog()
    expect(screen.getByText('运行前请先填写必填项：文件')).toBeTruthy()
    const start = screen.getByRole('button', { name: '开始运行' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'a.md' } })
    expect(screen.queryByText('运行前请先填写必填项：文件')).toBeNull()
    expect(start.disabled).toBe(false)
  })

  it('POSTs the built payload and hands the 202 run id to onStarted', async () => {
    const world = mountDialog()
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'a.md' } })
    fireEvent.change(screen.getByLabelText('上限'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    await waitFor(() => {
      expect(world.onStarted).toHaveBeenCalledWith('r_9')
    })
    const post = world.requests.find((request) => request.method === 'POST')
    expect(post?.url.pathname).toBe('/api/v1/workflows/w_1/runs')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({
      input: { path: 'a.md', limit: 5 },
      sandbox: 'workspace-write',
    })
  })

  it('merges the advanced JSON input over the field values', async () => {
    const world = mountDialog()
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'a.md' } })
    fireEvent.click(screen.getByRole('button', { name: '高级 JSON 输入' }))
    fireEvent.change(screen.getByLabelText('高级 JSON 输入'), { target: { value: '{"limit": 9}' } })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    await waitFor(() => {
      expect(world.onStarted).toHaveBeenCalledWith('r_9')
    })
    const post = world.requests.find((request) => request.method === 'POST')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({
      input: { path: 'a.md', limit: 9 },
      sandbox: 'workspace-write',
    })
  })

  it('blocks the start on invalid advanced JSON', () => {
    const world = mountDialog()
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'a.md' } })
    fireEvent.click(screen.getByRole('button', { name: '高级 JSON 输入' }))
    fireEvent.change(screen.getByLabelText('高级 JSON 输入'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    expect(screen.getByText('高级输入不是合法的 JSON 对象')).toBeTruthy()
    expect(world.requests.some((request) => request.method === 'POST')).toBe(false)
    expect(world.onStarted).not.toHaveBeenCalled()
  })

  it('closes through Cancel', () => {
    const world = mountDialog()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(world.onClose).toHaveBeenCalledTimes(1)
  })
})
