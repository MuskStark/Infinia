/*
 * F2.7 search-result route wiring: an expanded ledger row's search hits
 * call back through MessageList → ActivityCard → ToolDetail into the page's
 * open-file entry point, which opens the workspace panel around the file
 * preview — the exact composition ChatPage mounts (ChatLayout + the panel
 * with the host-controlled previewPath), rendered with the real components
 * and a fake-fetch Api.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { initialView, reduce, type Event, type SessionView } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { jsonResponse, createFakeApi, type FetchHandler } from '../../test/chatHarness.js'
import { ApiProvider } from '../session/api.js'
import { ChatLayout } from '../layout/ChatLayout.js'
import { resetWorkspacePanelStoreForTests, workspacePanelStore } from '../layout/workspacePanel.js'
import { MessageList } from '../messages/MessageList.js'
import { WorkspacePanel } from '../workspace/index.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetWorkspacePanelStoreForTests()
})

afterEach(cleanup)

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_open'

function searchRunView(): SessionView {
  let view: SessionView = initialView
  const events: Event[] = [
    { seq: 1, ts: TS, sessionId: SID, turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1' } },
    {
      seq: 2, ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.created',
      payload: { callId: 'c_1', tool: 'grep', effect: 'read', target: 'copyText' },
    },
    {
      seq: 3, ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.completed',
      payload: { callId: 'c_1', tool: 'grep', effect: 'read', target: 'copyText', durationMs: 120, summary: '12 处匹配' },
    },
  ]
  for (const event of events) view = reduce(view, event)
  return view
}

const SEARCH_DETAIL = {
  kind: 'search',
  query: 'copyText',
  matches: [{ path: 'src/app.tsx', line: 12, snippet: 'platform.copyText(text)' }],
} as const

/** The page-shaped harness: the ChatPage composition with its open-file entry. */
function PageHarness(): ReactNode {
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  // ChatPage's openWorkspaceFile (chat/page/ChatPage.tsx): set the preview,
  // then open the panel around it.
  const openWorkspaceFile = (path: string): void => {
    setPreviewPath(path)
    workspacePanelStore.setOpen(true)
  }
  return (
    <ChatLayout
      sessionId={SID}
      title='修复登录页'
      modelLabel={null}
      sandbox={null}
      workspaceName={null}
      messages={
        <MessageList
          view={searchRunView()}
          renderMarkdown={(text) => <pre>{text}</pre>}
          onLoadDetail={() => Promise.resolve(SEARCH_DETAIL)}
          onOpenFile={openWorkspaceFile}
        />
      }
      workspacePanel={
        <WorkspacePanel
          workspace={{ rootPath: '/tmp/ws', name: 'ws' }}
          previewPath={previewPath}
          onPreviewPathChange={setPreviewPath}
          onOpenFile={openWorkspaceFile}
        />
      }
    />
  )
}

describe('search result → workspace preview (F2.7 route)', () => {
  it('opening a search-result row opens the panel and previews the file', async () => {
    const handler: FetchHandler = (request) => {
      const { pathname, searchParams } = request.url
      if (request.method === 'GET' && pathname === '/api/v1/workspace/file') {
        return jsonResponse(200, {
          path: searchParams.get('path') ?? '',
          kind: 'text',
          content: 'hello world',
          sizeBytes: 11,
          truncated: false,
        })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const { api } = createFakeApi(handler)
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <ApiProvider api={api}>
          <PageHarness />
        </ApiProvider>
      </QueryClientProvider>,
    )

    expect(document.querySelector('[data-part="workspace-panel"]')).toBeNull()

    // Expand the ledger row; the detail loader resolves the search hits.
    fireEvent.click(document.querySelector('[data-part="tool-card-row"]')!)
    fireEvent.click(await screen.findByText('src/app.tsx:12'))

    await waitFor(() => {
      expect(document.querySelector('[data-part="workspace-panel"]')).not.toBeNull()
    })
    expect(await screen.findByText('hello world')).toBeTruthy()
    expect(document.querySelector('[data-part="preview-path"]')?.textContent).toBe('src/app.tsx')
    unmount()
  })
})
