/*
 * F4.11 log viewer against the fake api (S-15 LogEntry {ts, level, scope,
 * message} in {items, nextCursor} envelopes): 全部/错误/警告 filters hit
 * GET /logs?level= (warn and error only — the server rolls warn up to
 * include error, so the UI sends the level verbatim), entries arrive
 * newest-first and render oldest-first, follow tail pins to the bottom and
 * pauses on user scroll-up, copy rides Platform.copyText, the count/
 * truncation hint reflects the display cap, and 打开所在文件夹 exists only
 * on desktop.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { formatLogLine, LogsPage, levelParamOf } from './LogsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  client: {},
  system: { dataDir: '/data', version: '1.2.0' },
}

interface LogFixture {
  entries: Array<{ ts: string; level: 'debug' | 'info' | 'warn' | 'error'; scope: string; message: string }>
}

/** Answers GET /logs newest-first, honouring ?level= and ?cursor= lazily. */
function logsHandler(record: RecordedRequest[], fixture: LogFixture): FetchHandler {
  return (request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/logs') {
      const level = request.url.searchParams.get('level')
      const ordered = [...fixture.entries].reverse().filter((entry) => {
        if (level === null) return true
        return level === 'warn' ? entry.level === 'warn' || entry.level === 'error' : entry.level === level
      })
      return jsonResponse(200, { items: ordered, nextCursor: null })
    }
    return jsonResponse(200, DOC)
  }
}

function renderPage(fixture: LogFixture, desktop = false): { requests: RecordedRequest[] } {
  const record: RecordedRequest[] = []
  const { api } = createFakeApi(logsHandler(record, fixture))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform({ desktop })}>
            <ApiProvider api={api}>
              <LogsPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record }
}

const FIXTURE: LogFixture = {
  entries: [
    { ts: '2026-12-01T06:02:11.204Z', level: 'info', scope: 'session', message: 'session s_1 created' },
    { ts: '2026-12-01T06:02:15.930Z', level: 'warn', scope: 'tool', message: 'target outside granted roots' },
    { ts: '2026-12-01T06:02:40.112Z', level: 'error', scope: 'mcp', message: 'server github connect failed' },
    { ts: '2026-12-01T06:03:01.472Z', level: 'info', scope: 'turn', message: 'turn t_1 completed' },
  ],
}

/** The pages mark nodes with data-part; resolve one, waiting for the query. */
async function findPart(part: string): Promise<HTMLElement> {
  return waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-part="${part}"]`)
    if (el === null) throw new Error(`missing [data-part="${part}"]`)
    return el
  })
}

/** All nodes with the data-part (call after await findPart). */
function partAll(part: string): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-part="${part}"]`))
}

describe('LogsPage (F4.11)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage(FIXTURE)
    await findPart('logs-line')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders entries oldest-first with a single-file selector kept for later', async () => {
    renderPage(FIXTURE)
    // R87 (card U5): no in-page heading — the nav carries the 日志 label.
    expect(screen.queryByRole('heading', { name: '日志' })).toBeNull()
    const file = screen.getByRole('combobox', { name: '日志文件' })
    expect(file).toBeTruthy()
    expect(file.querySelectorAll('option')).toHaveLength(1)
    await findPart('logs-line')
    const lines = partAll('logs-line')
    expect(lines).toHaveLength(4)
    // Newest-first payload, oldest-first display: s_1 leads, the newest
    // (turn t_1) closes the list, the error row sits in between.
    expect(lines[0]!.textContent).toContain('session s_1 created')
    expect(lines[2]!.textContent).toContain('server github connect failed')
    expect(lines[2]!.textContent).toContain('ERROR')
    expect(lines[3]!.textContent).toContain('turn t_1 completed')
    expect((await findPart('logs-count')).textContent).toContain('4 行')
  })

  it('the 全部/错误/警告 filters drive GET /logs?level=', async () => {
    const { requests } = renderPage(FIXTURE)
    fireEvent.click(screen.getByRole('button', { name: '警告' }))
    await waitFor(() => {
      expect(requests.some((r) => r.url.pathname === '/api/v1/logs' && r.url.searchParams.get('level') === 'warn')).toBe(true)
    })
    await findPart('logs-line')
    expect(partAll('logs-line')).toHaveLength(2) // server rolls warn up to error (R24)
    fireEvent.click(screen.getByRole('button', { name: '错误' }))
    await waitFor(() => {
      expect(requests.some((r) => r.url.pathname === '/api/v1/logs' && r.url.searchParams.get('level') === 'error')).toBe(true)
    })
    await waitFor(() => {
      expect(partAll('logs-line')).toHaveLength(1)
    })
    fireEvent.click(screen.getByRole('button', { name: '全部' }))
    await waitFor(() => {
      expect(requests.some((r) => r.url.searchParams.get('level') === null)).toBe(true)
    })
  })

  it('copies the rendered lines through Platform.copyText', async () => {
    const platform = createFakePlatform()
    const record: RecordedRequest[] = []
    const { api } = createFakeApi(logsHandler(record, FIXTURE))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={platform}>
              <ApiProvider api={api}>
                <LogsPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    await findPart('logs-line')
    fireEvent.click(screen.getByRole('button', { name: '复制' }))
    await waitFor(() => {
      expect(platform.copyText).toHaveBeenCalledTimes(1)
      const text = vi.mocked(platform.copyText).mock.calls[0]![0] as string
      expect(text.split('\n')).toHaveLength(4)
    })
  })

  it('follow tail pins to the bottom and pauses when the user scrolls up', async () => {
    renderPage(FIXTURE)
    const view = await findPart('logs-view')
    const follow = (await findPart('logs-follow')) as HTMLInputElement
    expect(follow.checked).toBe(true)
    // jsdom has no layout: shadow scrollTop and pin the box metrics so both
    // the follow effect and the pause heuristic are observable.
    let scrollTop = 0
    Object.defineProperty(view, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    Object.defineProperty(view, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(view, 'clientHeight', { value: 200, configurable: true })
    // Re-arm the follow effect (it already ran before the metrics existed):
    // with follow on, the view pins to the bottom.
    fireEvent.click(follow) // off
    fireEvent.click(follow) // on
    await waitFor(() => {
      expect(scrollTop).toBe(1000)
    })
    // User scrolls up: the gap exceeds the pause threshold → follow pauses.
    scrollTop = 100
    fireEvent.scroll(view)
    const followAfterPause = (await findPart('logs-follow')) as HTMLInputElement
    await waitFor(() => {
      expect(followAfterPause.checked).toBe(false)
    })
    // Back at the bottom: follow re-arms itself.
    scrollTop = 800
    fireEvent.scroll(view)
    const followAfterRearm = (await findPart('logs-follow')) as HTMLInputElement
    await waitFor(() => {
      expect(followAfterRearm.checked).toBe(true)
    })
  })

  it('打开所在文件夹 exists on desktop (logs dir under the data dir) and not in the browser', async () => {
    const desktopPlatform = createFakePlatform({ desktop: true })
    const record: RecordedRequest[] = []
    const { api } = createFakeApi(logsHandler(record, FIXTURE))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <PlatformProvider platform={desktopPlatform}>
              <ApiProvider api={api}>
                <LogsPage />
              </ApiProvider>
            </PlatformProvider>
          </DialogHost>
        </ToastHost>
      </QueryClientProvider>,
    )
    await findPart('logs-line')
    fireEvent.click(screen.getByRole('button', { name: '打开所在文件夹' }))
    await waitFor(() => {
      expect(desktopPlatform.revealInFolder).toHaveBeenCalledWith('/data/logs')
    })
    cleanup()
    renderPage(FIXTURE, false)
    await findPart('logs-line')
    expect(screen.queryByRole('button', { name: '打开所在文件夹' })).toBeNull()
  })

  it('caps the display at the last 500 lines with a truncation hint', async () => {
    const many: LogFixture = {
      entries: Array.from({ length: 501 }, (_, index) => ({
        ts: `2026-12-01T06:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.${String(index % 1000).padStart(3, '0')}Z`,
        level: 'info' as const,
        scope: 'bulk',
        message: `entry ${index}`,
      })),
    }
    renderPage(many)
    await findPart('logs-line')
    expect(partAll('logs-line')).toHaveLength(500)
    expect((await findPart('logs-count')).textContent).toContain('只显示最后 500 行')
  })

  it('levelParamOf maps the filter to the query value', () => {
    expect(levelParamOf('all')).toBeUndefined()
    expect(levelParamOf('warn')).toBe('warn')
    expect(levelParamOf('error')).toBe('error')
  })

  it('formatLogLine renders time, padded level and scope in the local zone', () => {
    const ts = '2026-12-01T06:02:11.204Z'
    const date = new Date(ts)
    const pad = (value: number, width = 2): string => String(value).padStart(width, '0')
    const expectedTime = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
    expect(formatLogLine({ ts, level: 'info', scope: 'session', message: 'hi' })).toBe(
      `${expectedTime} INFO  [session] hi`,
    )
  })
})
