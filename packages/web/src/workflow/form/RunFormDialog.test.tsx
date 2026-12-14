/*
 * F3.3 acceptance: the run form renders one control per start-node field type
 * (all nine, E11), a missing required field blocks the submit with
 * 「<label>：必填」 and keeps the dialog open (E10), file/directory inputs pick
 * through the Platform seam, and an accepted submit POSTs the built payload
 * to POST /workflows/:id/runs and hands the run id to onStarted. Fake fetch
 * Api and a stub Platform — no network, no real picker.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Platform } from '@infinia/v2-client'
import type { Run, Workflow, WorkflowGraphFieldDef } from '@infinia/v2-protocol'
import { DialogHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import {
  createFakeApi,
  jsonResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { RunForm } from './RunFormDialog.js'

beforeAll(async () => {
  // jsdom lacks ResizeObserver; the Radix Switch (boolean field, sandbox pill)
  // measures its trigger through one.
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub
  await initI18n()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const WORKFLOW_BASE = { createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' } as const

const RUN: Run = {
  id: 'r_9',
  workflowId: 'w_1',
  status: 'running',
  steps: [],
  startedAt: '2026-12-03T10:00:00Z',
}

function workflowWith(inputs: WorkflowGraphFieldDef[]): Workflow {
  return {
    id: 'w_1',
    name: '发布前检查',
    graph: { nodes: [{ id: 'start', type: 'start', inputs }], edges: [] },
    ...WORKFLOW_BASE,
  }
}

const NINE_INPUTS: WorkflowGraphFieldDef[] = [
  { id: 'version', type: 'string', label: '版本号', required: true },
  { id: 'notes', type: 'text', label: '更新说明' },
  { id: 'limit', type: 'number', label: '上限', default: 5 },
  { id: 'notify', type: 'boolean', label: '发布后通知' },
  {
    id: 'platform',
    type: 'choice',
    label: '平台',
    required: true,
    options: [
      { value: 'mac', label: 'macOS' },
      { value: 'win', label: 'Windows' },
    ],
  },
  { id: 'signFile', type: 'file', label: '签名文件' },
  { id: 'outDir', type: 'directory', label: '输出目录' },
  { id: 'tags', type: 'array', label: '标签' },
  { id: 'meta', type: 'object', label: '元数据', default: { a: 1 } },
]

function platformStub(
  overrides: Partial<Pick<Platform, 'pickFiles' | 'pickDirectory'>> = {},
): Platform {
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

interface RunFormWorld {
  requests: RecordedRequest[]
  onStarted: (runId: string) => void
  onClose: () => void
}

function mountRunForm(
  workflow: Workflow,
  options: { platform?: Platform; onRun?: FetchHandler } = {},
): RunFormWorld {
  const runHandler: FetchHandler =
    options.onRun ??
    ((request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/workflows/w_1/runs') {
        return jsonResponse(202, RUN)
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
  const fake = createFakeApi(runHandler)
  const onStarted = vi.fn<(runId: string) => void>()
  const onClose = vi.fn<() => void>()
  const tree: ReactNode = (
    <ApiProvider api={fake.api}>
      <PlatformProvider platform={options.platform ?? platformStub()}>
        <DialogHost>
          <RunForm workflow={workflow} onStarted={onStarted} onClose={onClose} />
        </DialogHost>
      </PlatformProvider>
    </ApiProvider>
  )
  render(tree)
  return { requests: fake.requests, onStarted, onClose }
}

describe('RunForm (F3.3)', () => {
  it('renders one control per start-node field type, all nine, with defaults (E11)', () => {
    mountRunForm(workflowWith(NINE_INPUTS))
    // string / text / number
    const version = screen.getByLabelText('版本号') as HTMLInputElement
    expect(version.tagName).toBe('INPUT')
    const notes = screen.getByLabelText('更新说明') as HTMLTextAreaElement
    expect(notes.tagName).toBe('TEXTAREA')
    const limit = screen.getByLabelText('上限') as HTMLInputElement
    expect(limit.getAttribute('type')).toBe('number')
    expect(limit.value).toBe('5')
    // boolean
    expect(screen.getByRole('switch', { name: '发布后通知' }).getAttribute('aria-checked')).toBe('false')
    // choice: every option label is reachable
    const platform = screen.getByLabelText('平台') as HTMLSelectElement
    expect(platform.tagName).toBe('SELECT')
    expect(screen.getByRole('option', { name: 'macOS' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Windows' })).toBeTruthy()
    // file / directory: empty read-only path boxes with pick buttons
    expect(screen.getAllByText('未选择').length).toBe(2)
    expect(screen.getByRole('button', { name: '选择文件' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '选择目录' })).toBeTruthy()
    // array / object: JSON textareas; the object prefills its default
    expect((screen.getByLabelText('标签') as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByLabelText('元数据') as HTMLTextAreaElement).value).toBe('{"a":1}')
  })

  it('blocks the submit on a missing required field, then posts the payload (E10)', async () => {
    const world = mountRunForm(
      workflowWith([
        { id: 'path', type: 'string', label: '文件', required: true },
        { id: 'limit', type: 'number', label: '上限' },
      ]),
    )
    fireEvent.change(screen.getByLabelText('上限'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    // Blocked: no request, the dialog stays open, only the offending field errs.
    expect(world.requests.some((request) => request.method === 'POST')).toBe(false)
    expect(screen.getByText('文件：必填')).toBeTruthy()
    expect(screen.queryByText('上限：必填')).toBeNull()
    expect(screen.getByText('运行：发布前检查')).toBeTruthy()
    // Filled in: the dialog hands the accepted run to onStarted.
    fireEvent.change(screen.getByLabelText('文件'), { target: { value: 'a.md' } })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    await waitFor(() => {
      expect(world.onStarted).toHaveBeenCalledWith('r_9')
    })
    const post = world.requests.find((request) => request.method === 'POST')
    expect(post?.url.pathname).toBe('/api/v1/workflows/w_1/runs')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({ input: { path: 'a.md', limit: 5 }, sandbox: 'read-only' })
  })

  it('picks file and directory inputs through the Platform seam', async () => {
    const picked = new File(['bytes'], 'sign.pkg', { type: 'application/octet-stream' })
    Object.defineProperty(picked, 'path', { value: '/tmp/release/sign.pkg' })
    const pickFiles = vi.fn<() => Promise<File[]>>()
    pickFiles.mockResolvedValue([picked])
    const pickDirectory = vi.fn<() => Promise<string | null>>()
    pickDirectory.mockResolvedValue('/tmp/release/out')
    const world = mountRunForm(
      workflowWith([
        { id: 'sign', type: 'file', label: '签名文件', required: true },
        { id: 'outDir', type: 'directory', label: '输出目录' },
      ]),
      { platform: platformStub({ pickFiles, pickDirectory }) },
    )
    expect(pickFiles).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await waitFor(() => {
      expect(screen.getByText('/tmp/release/sign.pkg')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '选择目录' }))
    await waitFor(() => {
      expect(screen.getByText('/tmp/release/out')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '开始运行' }))
    await waitFor(() => {
      expect(world.onStarted).toHaveBeenCalledWith('r_9')
    })
    const post = world.requests.find((request) => request.method === 'POST')
    expect(JSON.parse(post?.bodyText ?? '{}')).toEqual({
      input: { sign: '/tmp/release/sign.pkg', outDir: '/tmp/release/out' },
      sandbox: 'read-only',
    })
  })
})
