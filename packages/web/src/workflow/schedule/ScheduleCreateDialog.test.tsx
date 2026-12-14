/*
 * §9.4 walkthrough fix 4 acceptance: a schedule cannot ask for input at fire
 * time, so the create dialog must collect the selected workflow's start-node
 * inputs through the run form's nine field-type controls (F3.3 reuse) and
 * submit the filled values as Schedule.input. A required field left empty
 * blocks the submit with 「<label>：必填」; empty optional fields are omitted;
 * a workflow without start inputs keeps the JSON textarea. Fake fetch Api —
 * no network.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Platform } from '@infinia/v2-client'
import type { Schedule, Workflow, WorkflowGraphFieldDef } from '@infinia/v2-protocol'
import { DialogHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import {
  createFakeApi,
  jsonResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { ScheduleCreateDialog } from './ScheduleCreateDialog.js'

/** The typed input fields render file/directory pickers through the Platform seam. */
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

beforeAll(async () => {
  // jsdom lacks ResizeObserver; the create dialog's Radix Switch measures its
  // trigger through one.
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

const INPUTS: WorkflowGraphFieldDef[] = [
  { id: 'topic', type: 'text', label: '主题', required: true },
  { id: 'limit', type: 'number', label: '条数' },
]

const WORKFLOWS: Workflow[] = [
  { id: 'w_req', name: '读文件写摘要', graph: { nodes: [{ id: 'start', type: 'start', inputs: INPUTS }], edges: [] }, ...WORKFLOW_BASE },
  { id: 'w_plain', name: '清理临时分支', graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] }, ...WORKFLOW_BASE },
]

const CREATED: Schedule = {
  id: 'sc_new',
  name: '每日摘要',
  trigger: { kind: 'interval', intervalSeconds: 3600 },
  workflowId: 'w_req',
  enabled: true,
}

interface DialogWorld {
  requests: RecordedRequest[]
  onCreated: ReturnType<typeof vi.fn<(schedule: Schedule) => void>>
  onClose: ReturnType<typeof vi.fn<() => void>>
}

function mountDialog(): DialogWorld {
  const handler: FetchHandler = (request) => {
    if (request.method === 'POST' && request.url.pathname === '/api/v1/schedules') {
      return jsonResponse(201, { ...CREATED, name: JSON.parse(request.bodyText ?? '{}').name })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  const fake = createFakeApi(handler)
  const onCreated = vi.fn<(schedule: Schedule) => void>()
  const onClose = vi.fn<() => void>()
  const tree: ReactNode = (
    <ApiProvider api={fake.api}>
      <PlatformProvider platform={platformStub()}>
        <DialogHost>
          <ScheduleCreateDialog workflows={WORKFLOWS} onClose={onClose} onCreated={onCreated} api={fake.api} />
        </DialogHost>
      </PlatformProvider>
    </ApiProvider>
  )
  render(tree)
  return { requests: fake.requests, onCreated, onClose }
}

/** Opens the dialog and selects the given workflow. */
function prepare(workflowId: string): DialogWorld {
  const world = mountDialog()
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '每日摘要' } })
  fireEvent.change(screen.getByLabelText('工作流'), { target: { value: workflowId } })
  return world
}

describe('ScheduleCreateDialog with workflow inputs (§9.4 fix 4)', () => {
  it('renders typed controls for the start-node fields instead of the JSON textarea', () => {
    prepare('w_req')
    expect(screen.getByLabelText('主题')).toBeTruthy()
    expect(screen.getByLabelText('条数')).toBeTruthy()
    // The raw JSON textarea is replaced by the typed controls.
    expect(screen.queryByLabelText('输入（JSON，可选）')).toBeNull()
    // The hint explains that these values are fixed at trigger time.
    expect(screen.getByText(/固定值/)).toBeTruthy()
  })

  it('keeps the JSON textarea for a workflow without start inputs', () => {
    prepare('w_plain')
    expect(screen.getByLabelText('输入（JSON，可选）')).toBeTruthy()
    expect(screen.queryByLabelText('主题')).toBeNull()
  })

  it('blocks the submit while a required input is empty, then submits the typed values as input', async () => {
    const world = prepare('w_req')
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    // Blocked: no request, the dialog stays open, the offending field errs.
    expect(world.requests.some((request) => request.method === 'POST')).toBe(false)
    expect(screen.getByText('主题：必填')).toBeTruthy()
    expect(world.onCreated).not.toHaveBeenCalled()
    // Filled in: the values ride Schedule.input; the empty optional stays out.
    fireEvent.change(screen.getByLabelText('主题'), { target: { value: '周报' } })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await waitFor(() => {
      expect(world.onCreated).toHaveBeenCalledTimes(1)
    })
    const post = world.requests.find((request) => request.method === 'POST')
    expect(post?.url.pathname).toBe('/api/v1/schedules')
    const body = JSON.parse(post?.bodyText ?? '{}') as Record<string, unknown>
    expect(body.input).toEqual({ topic: '周报' })
  })
})
