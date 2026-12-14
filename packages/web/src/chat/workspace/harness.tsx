// Test-only harness for the workspace panel (card F2.15). Reuses the chat
// fake-fetch Api from src/test/chatHarness.tsx (no network anywhere) and
// mounts WorkspacePanel under the provider stack the page would give it:
// a fresh QueryClient, ApiProvider, and the dialog + toast hosts the
// revert flows talk to.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, type RenderResult } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { Api } from '@infinia/v2-client'
import type { FileChange, TreeNode, Workspace, WorkspaceFile } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { useTranslation } from 'react-i18next'

import {
  createFakeApi,
  jsonResponse,
  noContentResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { ApiProvider } from '../session/api.js'
import { FileTree } from './FileTree.js'
import { WorkspacePanel } from './WorkspacePanel.js'

export type { RecordedRequest }
export { jsonResponse, noContentResponse }

export interface TreePage {
  items: TreeNode[]
  nextCursor: string | null
}

export interface DiffPage {
  path: string
  diff: string
  truncated: boolean
}

export interface WorkspaceWorld {
  /** Directory listings by path; `null` is the root listing. */
  tree(path: string | null): TreePage
  changes: { items: FileChange[]; nextCursor: string | null }
  /** Preview payload by path; `null` answers 404 FILE_NOT_FOUND. */
  file(path: string): WorkspaceFile | null
  /** Unified diff by path; `null` (or omitted) answers 404 FILE_NOT_FOUND. */
  diff?(path: string): DiffPage | null
  /** When true, GET /workspace/tree answers 500. */
  treeFails?: boolean
  /** When true, GET /workspace/changes answers 500. */
  changesFail?: boolean
  /** When true, POST /workspace/revert answers 500. */
  revertFails?: boolean
  /** When true, GET /workspace/diff answers 500. */
  diffFails?: boolean
}

/** Routes the workspace endpoints against a caller-supplied world. */
export function workspaceHandler(world: WorkspaceWorld): FetchHandler {
  return (request) => {
    const { pathname, searchParams } = request.url
    if (pathname === '/api/v1/workspace/tree') {
      if (world.treeFails === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom', details: {} } })
      }
      const raw = searchParams.get('path')
      return jsonResponse(200, world.tree(raw === null ? null : raw))
    }
    if (pathname === '/api/v1/workspace/changes') {
      if (world.changesFail === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom', details: {} } })
      }
      return jsonResponse(200, world.changes)
    }
    if (pathname === '/api/v1/workspace/changes') {
      return jsonResponse(200, world.changes)
    }
    if (pathname === '/api/v1/workspace/file') {
      const file = world.file(searchParams.get('path') ?? '')
      if (file === null) {
        return jsonResponse(404, { error: { code: 'FILE_NOT_FOUND', message: 'no such file', details: {} } })
      }
      return jsonResponse(200, file)
    }
    if (pathname === '/api/v1/workspace/diff') {
      if (world.diffFails === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom', details: {} } })
      }
      const page = world.diff?.(searchParams.get('path') ?? '') ?? null
      if (page === null) {
        return jsonResponse(404, { error: { code: 'FILE_NOT_FOUND', message: 'no such file', details: {} } })
      }
      return jsonResponse(200, page)
    }
    if (pathname === '/api/v1/workspace/revert' && request.method === 'POST') {
      if (world.revertFails === true) {
        return jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom', details: {} } })
      }
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'unexpected route', details: {} } })
  }
}

export interface RenderedPanel {
  view: RenderResult
  requests: RecordedRequest[]
  unmount(): void
}

export interface RenderPanelOptions {
  onOpenFile?: (path: string) => void
  /** Host-controlled preview selection (F2.7 route); undefined = uncontrolled. */
  previewPath?: string | null
  onPreviewPathChange?: (path: string | null) => void
}

/** The provider stack the chat page gives the panel, with a fake Api. */
function PanelProviders({
  api,
  queryClient,
  children,
}: {
  api: Api
  queryClient: QueryClient
  children: ReactNode
}): ReactNode {
  const { t } = useTranslation()
  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <ToastHost labels={{ close: t('app.common.close') }}>
          <DialogHost>{children}</DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
}

export function renderPanel(
  workspace: Workspace | null,
  world: WorkspaceWorld,
  options: RenderPanelOptions = {},
): RenderedPanel {
  const fake = createFakeApi(workspaceHandler(world))
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = render(
    <PanelProviders api={fake.api} queryClient={queryClient}>
      <WorkspacePanel
        onOpenFile={options.onOpenFile}
        previewPath={options.previewPath}
        onPreviewPathChange={options.onPreviewPathChange}
        workspace={workspace}
      />
    </PanelProviders>,
  )
  return { view, requests: fake.requests, unmount: () => view.unmount() }
}

/** A bare FileTree under the query provider, for tree-focused tests. */
export function renderTree(
  world: WorkspaceWorld,
  props: { selectedPath: string | null; onOpenFile(path: string): void },
): RenderedPanel {
  const fake = createFakeApi(workspaceHandler(world))
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <FileTree onOpenFile={props.onOpenFile} selectedPath={props.selectedPath} />
      </ApiProvider>
    </QueryClientProvider>,
  )
  return { view, requests: fake.requests, unmount: () => view.unmount() }
}

/** All recorded requests hitting one method + path. */
export function requestsFor(
  requests: readonly RecordedRequest[],
  method: string,
  pathname: string,
): RecordedRequest[] {
  return requests.filter((request) => request.method === method && request.url.pathname === pathname)
}

export const BOUND_WORKSPACE: Workspace = { rootPath: '/tmp/ws', name: 'ws' }
export const UNBOUND_WORKSPACE: Workspace = { rootPath: null, name: null }
