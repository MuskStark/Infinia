import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LearningApp } from './App.js'
import { dictionary } from './i18n.js'
import type { ToolResult } from './bridge/result.js'
import { CONFIGURED, fail, LESSONS_PAGE, ok, PROGRESS_DATA } from './TestSupport.js'

const dict = dictionary('zh')

// vi.mock is hoisted above the imports, so LearningApp picks up the fake hook.
let created = false
const calls: { name: string; args: Record<string, unknown> }[] = []
let responders: Record<string, () => ToolResult> = {}
/** When set, the host replays one recorded tool-input/tool-result pair at attach time. */
let replay: { input: Record<string, unknown>; result: ToolResult } | null = null

const fakeApp = {
  addEventListener: vi.fn((event: string, handler: (params: unknown) => void) => {
    // The host replays the recorded pair right after the listeners exist (S-07 R27).
    if (replay !== null && event === 'toolinput') handler({ arguments: replay.input })
    if (replay !== null && event === 'toolresult') handler(callResultOf(replay.result))
  }),
  getHostContext: () =>
    replay === null
      ? { locale: 'zh-CN', theme: 'light' }
      : { locale: 'zh-CN', theme: 'light', toolInfo: { tool: { name: 'learning_progress' } } },
  getHostCapabilities: () => ({}),
  callServerTool: (request: { name: string; arguments?: Record<string, unknown> }): Promise<unknown> => {
    calls.push({ name: request.name, args: request.arguments ?? {} })
    const respond = responders[request.name]
    return Promise.resolve(callResultOf(respond === undefined ? ok({}) : respond()))
  },
}

vi.mock('@modelcontextprotocol/ext-apps/react', () => ({
  useApp: (options: { onAppCreated: (app: unknown) => void }) => {
    if (!created) {
      created = true
      options.onAppCreated(fakeApp)
    }
    return { app: fakeApp, isConnected: true, error: null }
  },
}))

/** ToolResult → the MCP CallToolResult the wire carries (bridge/result.ts reads it back). */
function callResultOf(result: ToolResult): Record<string, unknown> {
  return result.ok
    ? { content: [], structuredContent: result.data }
    : { content: [{ type: 'text', text: `${result.code}: ${result.message}` }], isError: true }
}

function configuredApp(): void {
  responders = {
    learning_config_get: () => ok({ configured: true, baseUrl: CONFIGURED.baseUrl, passkeyConfigured: true }),
    learning_progress: () => ok(PROGRESS_DATA),
    learning_lessons: () => ok({ kind: 'major', page: 1, pageSize: 16, totalCount: null, items: [] }),
  }
}

function namesCalled(): string[] {
  return calls.map(call => call.name)
}

function renderShell(): void {
  created = false
  calls.length = 0
  render(<LearningApp />)
}

afterEach(() => {
  replay = null
  cleanup()
})

describe('LearningApp', () => {
  it('shows the single page shell: title, 01 config card, progress cards, 02 list', async () => {
    configuredApp()
    renderShell()
    expect(screen.getByText(dict['app.title'])).toBeTruthy()
    expect(screen.getByText(dict['section.config'])).toBeTruthy()
    expect(screen.getByText(dict['section.lessons'])).toBeTruthy()
    expect(await screen.findByText('10.0 / 45.0 学时')).toBeTruthy()
  })

  it('on mount reads the config and, when fully configured, refreshes progress automatically', async () => {
    configuredApp()
    renderShell()
    await screen.findByText('10.0 / 45.0 学时')
    expect(namesCalled()).toContain('learning_config_get')
    expect(namesCalled()).toContain('learning_progress')
    expect(calls.find(call => call.name === 'learning_progress')?.args).toEqual({})
    expect(screen.getByText('https://learn.example.com')).toBeTruthy()
  })

  it('an unconfigured App never fetches progress and the list says what is missing', async () => {
    responders = {
      learning_config_get: () => ok({ configured: false, baseUrl: null, passkeyConfigured: false }),
      learning_lessons: () => fail('LEARNING_NOT_CONFIGURED'),
    }
    renderShell()
    expect((await screen.findByRole('alert')).textContent).toContain(dict['errors.notConfigured'])
    expect(namesCalled()).not.toContain('learning_progress')
    expect(namesCalled()).not.toContain('learning_lesson')
    expect(screen.getAllByText('0.0 / 0.0 学时').length).toBe(2)
  })

  it('once the PASSKEY makes the App fully configured, the list loads again (real host 2026-12-22)', async () => {
    // Found on the published build: the list's first answer was 尚未配置 and
    // nothing asked again after the PASSKEY was saved.
    let passkeyConfigured = false
    responders = {
      learning_config_get: () => ok({ configured: true, baseUrl: CONFIGURED.baseUrl, passkeyConfigured }),
      learning_lessons: () => (passkeyConfigured ? ok({ ...LESSONS_PAGE }) : fail('LEARNING_NOT_CONFIGURED')),
      learning_passkey_set: () => {
        passkeyConfigured = true
        return ok({ passkeyConfigured: true })
      },
      learning_progress: () => ok(PROGRESS_DATA),
    }
    renderShell()
    expect((await screen.findByRole('alert')).textContent).toContain(dict['errors.notConfigured'])
    const input = screen.getByLabelText(dict['config.passkey']) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'a=b; m0biletoken=t' } })
    fireEvent.click(screen.getByRole('button', { name: dict['config.savePasskey'] }))
    expect(await screen.findByText(LESSONS_PAGE.items[0]?.name ?? 'missing row')).toBeTruthy()
    expect(namesCalled().filter((name) => name === 'learning_lessons').length).toBe(2)
  })

  it('a failed refresh reports the code and keeps the numbers already on screen', async () => {
    configuredApp()
    let progressCalls = 0
    responders['learning_progress'] = () => {
      progressCalls += 1
      return progressCalls === 1 ? ok(PROGRESS_DATA) : fail('SESSION_EXPIRED')
    }
    renderShell()
    await screen.findByText('10.0 / 45.0 学时')
    fireEvent.change(screen.getByLabelText(dict['config.passkey']), { target: { value: 'Cookie: m0biletoken=tok' } })
    fireEvent.click(screen.getByRole('button', { name: dict['config.savePasskey'] }))
    expect((await screen.findByRole('alert')).textContent).toContain(dict['errors.sessionExpired'])
    expect(screen.getByText('10.0 / 45.0 学时')).toBeTruthy()
    expect(namesCalled()).toContain('learning_passkey_set')
    expect(calls.find(call => call.name === 'learning_passkey_set')?.args).toEqual({ passkey: 'Cookie: m0biletoken=tok' })
  })

  it('clicking a list row calls learning_lesson with businessType 64 for the major kind', async () => {
    configuredApp()
    responders['learning_lessons'] = () =>
      ok({ kind: 'major', page: 1, pageSize: 16, totalCount: null, items: LESSON_ROW })
    responders['learning_lesson'] = () =>
      ok({ lessonId: 101, name: '安全生产第一课', classHour: 1.5, progress: 60, passed: 0, coursewares: [] })
    renderShell()
    await screen.findByText('安全生产第一课')
    fireEvent.click(screen.getByText('安全生产第一课'))
    await waitFor(() => expect(namesCalled()).toContain('learning_lesson'))
    expect(calls.find(call => call.name === 'learning_lesson')?.args).toEqual({ lessonId: 101, businessType: 64 })
    expect(await screen.findByText('安全生产第一课 · 60%')).toBeTruthy()
  })

  it('the initial learning_progress replay seeds the cards without a new call', async () => {
    configuredApp()
    replay = { input: {}, result: ok(PROGRESS_DATA) }
    renderShell()
    await screen.findByText('10.0 / 45.0 学时')
    expect(namesCalled()).not.toContain('learning_progress')
    expect(namesCalled()).toContain('learning_config_get')
  })
})

const LESSON_ROW = [{ lessonId: 101, name: '安全生产第一课', classHour: 1.5, isOnline: 1, isPassed: 0 }]
