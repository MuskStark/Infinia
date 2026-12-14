// Test world for the composer cards (F2.11/F2.13): schema-valid fixtures for
// the fake fetch (session detail, settings, workspace tree, skills, queue
// routes), a scripted upload adapter and platform, and a harness that renders
// ChatComposer directly under the provider stack + a memory-history router.
// No real network and no real XHR anywhere.
import { act, render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { createApi, type Platform } from '@infinia/v2-client'
import type { Attachment, Event } from '@infinia/v2-protocol'
import { ToastHost } from '@infinia/v2-ui'

import { ApiProvider } from '../chat/session/api.js'
import { ingestEvent } from '../chat/session/viewStore.js'
import { ChatComposer, type ChatComposerProps } from '../chat/composer/ChatComposer.js'
import type { AttachmentUploader, UploadOptions } from '../chat/composer/xhrUpload.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { jsonResponse, noContentResponse, type RecordedRequest } from './chatHarness.js'

export const COMPOSER_TS = '2026-12-01T08:00:00.000Z'

export const ATTACHMENT: Attachment = {
  id: 'at_9',
  name: 'report.pdf',
  sizeBytes: 12,
  mediaType: 'application/pdf',
}

export const COMPOSER_SESSION = {
  id: 's_01',
  title: '修复登录页',
  model: null,
  sandbox: 'workspace-write',
  approvalPolicy: 'on-request',
  pinned: false,
  archived: false,
  status: 'idle',
  createdAt: COMPOSER_TS,
  updatedAt: COMPOSER_TS,
  // specs/projects R3 (card P1): the fixture session carries no project.
  projectId: null,
} as const

export const COMPOSER_NEW_SESSION = { ...COMPOSER_SESSION, id: 's_new', title: '' }

export const COMPOSER_SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: 'deepseek-v4-flash', defaultSandbox: 'workspace-write' },
  client: {},
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
} as const

export const TREE_ROOT = {
  items: [
    { name: 'src', path: 'src', kind: 'dir', childCount: 1 },
    { name: 'readme.md', path: 'readme.md', kind: 'file', sizeBytes: 5 },
  ],
  nextCursor: null,
} as const

export const TREE_SRC = {
  items: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file', sizeBytes: 3 }],
  nextCursor: null,
} as const

export const SKILLS = {
  items: [
    { id: 'sk_1', name: 'review', description: '代码评审', enabled: true, source: 'builtin', directory: '/skills/sk_1' },
    { id: 'sk_2', name: 'draft', description: '草稿', enabled: false, source: 'user', directory: '/skills/sk_2' },
  ],
  nextCursor: null,
} as const

export function composerTurn(status: 'running' | 'queued' = 'running'): {
  id: string
  sessionId: string
  status: 'running' | 'queued'
} {
  return { id: 't_new', sessionId: COMPOSER_SESSION.id, status }
}

/** The standard routes the composer's queries and mutations touch. */
export function composerWorld(
  overrides: { settings?: unknown; messageStatus?: number } = {},
): (request: RecordedRequest) => Response {
  return (request) => {
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, overrides.settings ?? COMPOSER_SETTINGS)
    if (path === '/api/v1/sessions/s_01') return jsonResponse(200, COMPOSER_SESSION)
    if (path === '/api/v1/workspace/tree') {
      return jsonResponse(200, (request.url.searchParams.get('path') ?? '') === '' ? TREE_ROOT : TREE_SRC)
    }
    if (path === '/api/v1/skills') return jsonResponse(200, SKILLS)
    if (path === '/api/v1/uploads/at_9' && request.method === 'DELETE') return noContentResponse()
    if (path === '/api/v1/sessions/s_01/messages' && request.method === 'POST') {
      return messageAnswer(overrides, COMPOSER_SESSION.id)
    }
    if (path === '/api/v1/sessions' && request.method === 'POST') return jsonResponse(201, COMPOSER_NEW_SESSION)
    if (path === '/api/v1/sessions/s_new/messages' && request.method === 'POST') {
      return messageAnswer(overrides, 's_new')
    }
    if (path === '/api/v1/sessions/s_01/queue/t_9') {
      if (request.method === 'PATCH') {
        return jsonResponse(200, { ...composerTurn('queued'), id: 't_9', queuePosition: 1 })
      }
      return noContentResponse()
    }
    if (path === '/api/v1/sessions/s_01/queue/t_9/steer' && request.method === 'POST') {
      return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

function messageAnswer(overrides: { messageStatus?: number }, sessionId: string): Response {
  if (overrides.messageStatus === 500) {
    return jsonResponse(500, { error: { code: 'BUDGET_EXHAUSTED', message: 'no budget' } })
  }
  return jsonResponse(201, { ...composerTurn('running'), sessionId })
}

export interface ScriptedUpload {
  uploader: AttachmentUploader
  calls: { file: File; options?: UploadOptions | undefined }[]
  resolve(index: number, attachment?: Attachment): void
  reject(index: number): void
}

/** An AttachmentUploader whose uploads settle only when the test says so. */
export function scriptedUpload(): ScriptedUpload {
  const calls: { file: File; options?: UploadOptions | undefined }[] = []
  const pending: { resolve: (attachment: Attachment) => void; reject: (error: unknown) => void }[] = []
  return {
    calls,
    uploader: {
      upload: (file, options) => {
        calls.push({ file, options })
        return new Promise<Attachment>((resolve, reject) => {
          pending.push({ resolve, reject })
        })
      },
    },
    resolve: (index, attachment = ATTACHMENT) => pending[index]!.resolve(attachment),
    reject: (index) => pending[index]!.reject(new Error('upload failed')),
  }
}

/** A Platform whose picker resolves once with `file`, then with nothing. */
export function scriptedPlatform(file: File): Platform {
  return {
    pickFiles: () => Promise.resolve([file]),
    pickDirectory: () => Promise.resolve(null),
    pickFilePath: () => Promise.resolve(null),
    openExternal: () => Promise.resolve(),
    revealInFolder: () => Promise.resolve(false),
    copyText: () => Promise.resolve(),
    copyImageToClipboard: () => Promise.resolve(),
    notify: () => Promise.resolve(),
    windowControls: () => ({
      minimize: () => Promise.resolve(),
      maximize: () => Promise.resolve(),
      close: () => Promise.resolve(),
    }),
    restartBackend: () => Promise.resolve(),
    checkForUpdate: () => Promise.resolve({ available: false }),
    capabilities: () => ({ desktop: false, systemNotifications: false, updates: false }),
  }
}

export interface RenderedComposer {
  requests: RecordedRequest[]
  pathname(): string
  emit(event: Event): void
  unmount(): void
}

/** Mounts the real ChatComposer under providers + a memory-history router. */
export function renderComposer(options: {
  sessionId: string | null
  handler: (request: RecordedRequest) => Response
  uploader?: AttachmentUploader | undefined
  platform?: Platform | undefined
}): RenderedComposer {
  const requests: RecordedRequest[] = []
  const fakeFetch: typeof fetch = async (input, init) => {
    const recorded: RecordedRequest = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      bodyText: typeof init?.body === 'string' ? init.body : null,
    }
    requests.push(recorded)
    return options.handler(recorded)
  }
  const api = createApi({ fetch: fakeFetch, baseUrl: 'http://127.0.0.1:8787', token: 'test-token' })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const props: ChatComposerProps = { sessionId: options.sessionId }
  if (options.uploader !== undefined) props.uploader = options.uploader
  const rootRoute = createRootRoute({
    component: (): ReactNode => <ChatComposer {...props} />,
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({
      initialEntries: [options.sessionId === null ? '/' : `/sessions/${options.sessionId}`],
    }),
  })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <PlatformProvider platform={options.platform ?? scriptedPlatform(new File(['x'], 'unused.txt'))}>
          <ToastHost labels={{ close: '关闭' }}>
            <RouterProvider router={router} />
          </ToastHost>
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>,
  )
  return {
    requests,
    pathname: () => router.state.location.pathname,
    emit: (event) => {
      act(() => {
        ingestEvent(event)
      })
    },
    unmount: () => {
      view.unmount()
    },
  }
}

/** The `turn.queued` event for the shared queue chip fixture (t_9). */
export function queuedTurnEvent(sessionId = COMPOSER_SESSION.id): Event {
  return {
    seq: 2,
    ts: COMPOSER_TS,
    sessionId,
    turnId: 't_1',
    type: 'turn.queued',
    payload: { turnId: 't_9', position: 1, text: '排队第一条' },
  }
}
