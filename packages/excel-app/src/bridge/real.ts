import type { App, McpUiHostContext, StandardSchemaV1 } from '@modelcontextprotocol/ext-apps'
import type { BridgeClient, InitialCall } from './client.js'
import { inferTool, mapCallFailure, mapToolResult, type ToolResult } from './result.js'
import type { Plan } from '../types.js'

export const APP_INFO = { name: 'infinia-excel', version: '1.0.0' } as const

/** The project extension request the host declares under `hostCapabilities.experimental`
 * (specs/excel R36, card R9.9): the native file and directory pickers. */
export const PICK_PATH_METHOD = 'infinia/pick-path'

/** The wire answer `{ path: string | null }`, checked loosely — the strictness lives in pickPath. */
const PICK_PATH_RESULT: StandardSchemaV1<unknown, Record<string, unknown>> = {
  '~standard': {
    version: 1,
    vendor: 'infinia',
    types: { input: undefined, output: {} },
    validate: (value: unknown) =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { value: value as Record<string, unknown> }
        : { issues: [{ message: 'pick-path result is not an object' }] },
  },
}

/**
 * A `split` may take minutes: the host applies its own timeoutHint (spec R33), so the client
 * uses a timeout far above it instead of the SDK's 60 s default. 2e9 ms stays below the 2^31-1
 * setTimeout ceiling, i.e. the promise stays pending until the host answers. A native picker
 * dialog can also stay open for minutes, so pickPath reuses it (card R9.9).
 */
const LONG_TIMEOUT_MS = 2_000_000_000

/** True exactly when the host declared `infinia/pick-path` as a non-null, non-array object. */
function supportsPickPath(instance: App): boolean {
  const declared = instance.getHostCapabilities()?.experimental?.[PICK_PATH_METHOD]
  return typeof declared === 'object' && declared !== null && !Array.isArray(declared)
}

export interface AppBridgeClient extends BridgeClient {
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
    initialPublished = true
    const input = recordedInput
    const result = recordedResult
    const tool = hostToolName ?? inferTool(result, input)
    if (tool === null) return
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
    if (app === null) return { ok: false, code: 'DENIED', message: 'bridge is not connected' }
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
    canPickPath: false,

    analyze(path: string): Promise<ToolResult> {
      return callTool('analyze', { path })
    },
    estimate(plan: Plan): Promise<ToolResult> {
      return callTool('estimate', { plan })
    },
    split(plan: Plan, outputDir: string): Promise<ToolResult> {
      const args: Record<string, unknown> = { plan }
      if (outputDir !== '') args['outputDir'] = outputDir
      return callTool('split', args)
    },
    browse(options: { path?: string; kind?: 'workbook' | 'directory' }): Promise<ToolResult> {
      const args: Record<string, unknown> = {}
      if (options.path !== undefined) args['path'] = options.path
      if (options.kind !== undefined) args['kind'] = options.kind
      return callTool('browse', args)
    },
    async pickPath(kind: 'file' | 'directory'): Promise<string | null> {
      if (app === null) return null
      const params: Record<string, unknown> =
        kind === 'file' ? { kind: 'file', accept: ['.xlsx'] } : { kind: 'directory' }
      try {
        const result = await app.request({ method: PICK_PATH_METHOD, params }, PICK_PATH_RESULT, {
          timeout: LONG_TIMEOUT_MS,
        })
        return typeof result['path'] === 'string' ? result['path'] : null
      } catch {
        // A denial, a timeout or a malformed answer all read as "the dialog was cancelled".
        return null
      }
    },
    async tellAssistant(text: string): Promise<void> {
      if (app === null) throw new Error('bridge is not connected')
      const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
      if (result.isError === true) throw new Error('message denied by user')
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
        client.canPickPath = supportsPickPath(app)
      }
      client.ready = true
      publishInitial()
      onChange?.()
    },
  }

  return client
}
