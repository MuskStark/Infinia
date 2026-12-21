import type { App, McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import type { InitialCall, LearningBridgeClient } from './client.js'
import { mapCallFailure, mapToolResult, type ToolResult } from './result.js'
import type { LessonKind } from '../types.js'

export const APP_INFO = { name: 'infinia-learning', version: '1.0.0' } as const

/**
 * Read answers come back in sub-seconds, but a write (`*_save` / `*_clear` /
 * `passkey_set`) waits for the host's in-card approval round-trip — as long as
 * the user takes to decide. 2e9 ms stays below the 2^31-1 setTimeout ceiling,
 * so the promise stays pending until the host answers.
 */
const LONG_TIMEOUT_MS = 2_000_000_000

export interface AppBridgeClient extends LearningBridgeClient {
  /** Registers the notification listeners; runs before the handshake completes. */
  attach(app: App): void
  /** Called once the handshake has completed; publishes host context and any initial pair. */
  markConnected(): void
}

export function createAppBridgeClient(onChange?: () => void): AppBridgeClient {
  let app: App | null = null
  let hostToolName: string | null = null
  let recordedInput: Record<string, unknown> | null = null
  let recordedResult: ToolResult | null = null
  let initialPublished = false

  function publishInitial(): void {
    if (initialPublished || recordedInput === null || recordedResult === null) return
    const input = recordedInput
    const result = recordedResult
    const tool = hostToolName
    // The pair usually arrives while the handshake is still running: keep the latch
    // open so markConnected publishes it once the tool name is known.
    if (tool === null) return
    initialPublished = true
    const initial: InitialCall = { tool, input, result }
    client.initial = initial
    onChange?.()
  }

  function applyContext(context: McpUiHostContext | undefined): void {
    client.locale = typeof context?.locale === 'string' && context.locale.startsWith('en') ? 'en' : 'zh'
    client.theme = context?.theme === 'dark' ? 'dark' : 'light'
    onChange?.()
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    if (app === null) return { ok: false, code: 'DENIED', message: '' }
    try {
      const result = await app.callServerTool({ name, arguments: args }, { timeout: LONG_TIMEOUT_MS })
      return mapToolResult(result)
    } catch (error) {
      return mapCallFailure(error)
    }
  }

  const client: AppBridgeClient = {
    ready: false,
    locale: 'zh',
    theme: 'light',
    initial: null,

    configGet: () => callTool('learning_config_get', {}),
    configSave: configJson => callTool('learning_config_save', { configJson }),
    configClear: () => callTool('learning_config_clear', {}),
    passkeySet: passkey => callTool('learning_passkey_set', { passkey }),
    passkeyClear: () => callTool('learning_passkey_clear', {}),
    progress: () => callTool('learning_progress', {}),
    lessons: (args: { kind: LessonKind; page?: number }) => {
      const request: Record<string, unknown> = { kind: args.kind }
      if (args.page !== undefined) request['page'] = args.page
      return callTool('learning_lessons', request)
    },
    lesson: (args: { lessonId: number; businessType?: 1 | 64; businessId?: number }) => {
      const request: Record<string, unknown> = { lessonId: args.lessonId }
      if (args.businessType !== undefined) request['businessType'] = args.businessType
      if (args.businessId !== undefined) request['businessId'] = args.businessId
      return callTool('learning_lesson', request)
    },

    attach(instance: App): void {
      app = instance
      instance.addEventListener('toolinput', params => {
        if (recordedInput === null) recordedInput = params.arguments ?? {}
        publishInitial()
      })
      instance.addEventListener('toolresult', params => {
        if (recordedResult === null) recordedResult = mapToolResult(params)
        publishInitial()
      })
      instance.addEventListener('hostcontextchanged', params => {
        applyContext(params)
      })
    },

    markConnected(): void {
      if (client.ready) return
      if (app !== null) {
        const context = app.getHostContext()
        const toolInfo = context?.toolInfo?.tool?.name
        hostToolName = typeof toolInfo === 'string' ? toolInfo : null
        applyContext(context)
      }
      client.ready = true
      publishInitial()
      onChange?.()
    },
  }

  return client
}
