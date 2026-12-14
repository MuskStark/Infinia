import os from 'node:os'

import { ComputerUse, ComputerUseError } from '@cherrystudio/computer-use'
import type { Action, AppInfo, AppSession, Element, Snapshot } from '@cherrystudio/computer-use'
import type {
  ComputerAction,
  ComputerApp,
  ComputerAppSession,
  ComputerImage,
  ComputerObservation,
  ComputerPort,
  ComputerActionResult,
  ComputerStatus,
  ComputerTree,
  Logger,
} from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import { createScreenshotEncoder } from './image.js'
import { LazyRuntime } from './runtime.js'
import type { ComputerRuntimeClient, ObserveStateInput } from './runtime.js'
import { mapCapabilities, mapPermissions, mapPlatform } from './status.js'

/**
 * The `ComputerPort` over the upstream `@cherrystudio/computer-use` runtime
 * (specs/computer/SPEC.md, card C2). The port forwards and normalizes: it
 * owns the lazy client lifecycle, the platform matrix (R5), the screenshot
 * ladder (R11) and the wire-type mapping — never global input, never
 * activation (R9). Every product decision (permissions, app resolution,
 * stale element references) lives in the agent-side tool.
 */

/** Everything platform- or process-specific is injectable; tests pass fakes. */
export interface ComputerPortDeps {
  /** Starts the SDK client; the default is the real `ComputerUse.start()`. */
  startClient?: () => Promise<ComputerRuntimeClient>
  /** Defaults to `process.platform`. */
  platform?: NodeJS.Platform
  /** Defaults to `os.release()` (the Darwin kernel major decides support). */
  osRelease?: string
  /** Screenshot encoder; the default is the sharp ladder (R11). */
  encode?: (png: Uint8Array) => Promise<ComputerImage | undefined>
  /** Defaults to a no-op logger. */
  logger?: Logger
}

const NOOP_LOGGER: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => NOOP_LOGGER,
}

function mapApp(app: AppInfo): ComputerApp {
  return app.identity === undefined
    ? { id: app.id, name: app.name }
    : { id: app.id, name: app.name, bundleId: app.identity }
}

function mapSession(session: AppSession): ComputerAppSession {
  return { sessionId: session.id, app: mapApp(session.app) }
}

/**
 * The element line format when the runtime's own rendered text is absent:
 * `<elementId> <role> <name> [<value>] {actions}` — the optional parts only
 * appear when present, one line per element, ids first so the model can
 * quote them back.
 */
function renderElement(element: Element): string {
  const value = element.value === undefined || element.value === '' ? '' : ` [${element.value}]`
  const actions = element.actions.length === 0 ? '' : ` {${element.actions.join(',')}}`
  return `${element.id} ${element.role} ${element.name}${value}${actions}`
}

function mapTree(tree: Snapshot['tree']): ComputerTree | undefined {
  if (tree.status !== 'available') return undefined
  const text = tree.text ?? tree.elements.map(renderElement).join('\n')
  return { text, truncated: [...tree.truncated] }
}

async function mapObservation(
  snapshot: Snapshot,
  encode: (png: Uint8Array) => Promise<ComputerObservation['image']>,
): Promise<ComputerObservation> {
  const tree = mapTree(snapshot.tree)
  const image =
    snapshot.screenshot.status === 'available' ? await encode(snapshot.screenshot.image.data) : undefined
  return {
    snapshotId: snapshot.id,
    window: { id: snapshot.window.id, title: snapshot.window.title },
    ...(tree === undefined ? {} : { tree }),
    ...(image === undefined ? {} : { image }),
  }
}

function mapAction(sessionId: string, snapshotId: string, action: ComputerAction): Action {
  const base = { appSessionId: sessionId, snapshotId, allowGlobalInput: false }
  const button = action.kind === 'click' && action.button !== undefined ? { button: action.button } : {}
  const count = action.kind === 'click' && action.count !== undefined ? { count: action.count } : {}
  switch (action.kind) {
    case 'click':
      if (action.element !== undefined) return { type: 'click', ...base, elementId: action.element, ...button, ...count }
      if (action.x !== undefined && action.y !== undefined) return { type: 'click', ...base, x: action.x, y: action.y, ...button, ...count }
      throw new Error('computer click needs an element or x/y coordinates')
    case 'press-key':
      return { type: 'pressKey', ...base, key: action.key }
    case 'type':
      return { type: 'typeText', ...base, text: action.text }
    case 'scroll':
      return {
        type: 'scroll',
        ...base,
        direction: action.direction,
        pages: action.pages,
        ...(action.element === undefined ? {} : { elementId: action.element }),
      }
    case 'drag':
      return { type: 'drag', ...base, from: action.from, to: action.to }
    case 'set-value':
      return { type: 'setValue', ...base, elementId: action.element, value: action.value }
    case 'perform':
      return { type: 'performSecondaryAction', ...base, elementId: action.element, actionId: action.action }
  }
}

/**
 * Builds the port. A runtime error carrying an upstream `code` is surfaced
 * per R15: `act` returns it as a `failed` result, the other calls reject
 * with an `AdapterError` carrying the upstream code; any other thrown value
 * is re-thrown unchanged.
 */
export function createComputerPort(deps: ComputerPortDeps = {}): ComputerPort & { close(): Promise<void> } {
  const platform = deps.platform ?? process.platform
  const osRelease = deps.osRelease ?? os.release()
  const logger = deps.logger ?? NOOP_LOGGER
  const encode = deps.encode ?? createScreenshotEncoder()
  const runtime = new LazyRuntime({ startClient: deps.startClient ?? (() => ComputerUse.start()), logger })

  /** Re-throws upstream errors as adapter errors, anything else unchanged. */
  const wrapUpstream = (error: unknown): unknown => {
    if (error instanceof ComputerUseError) return new AdapterError(error.code, error.message)
    return error
  }

  const unsupportedStatus = (): ComputerStatus | undefined => {
    const mapped = mapPlatform(platform, osRelease)
    if (mapped.platform !== 'unsupported') return undefined
    return { ...mapped, permissions: [], capabilities: [] }
  }

  const computeStatus = async (client: ComputerRuntimeClient, mapped: ComputerStatus['platform']): Promise<ComputerStatus> => {
    const [capabilities, permissions] = await Promise.all([
      client.getCapabilities(),
      client.getPermissionStatus(),
    ])
    return {
      platform: mapped,
      permissions: mapPermissions(permissions.permissions),
      capabilities: mapCapabilities(capabilities.capabilities),
    }
  }

  return {
    async status(): Promise<ComputerStatus> {
      const unsupported = unsupportedStatus()
      if (unsupported !== undefined) return unsupported
      const mapped = mapPlatform(platform, osRelease).platform
      try {
        const client = await runtime.acquire()
        return await computeStatus(client, mapped)
      } catch (error) {
        logger.warn('computer status failed', { message: error instanceof Error ? error.message : String(error) })
        return { platform: mapped, permissions: [], capabilities: [] }
      }
    },

    async requestAccess(signal: AbortSignal): Promise<ComputerStatus> {
      const unsupported = unsupportedStatus()
      if (unsupported !== undefined) return unsupported
      try {
        const client = await runtime.acquire()
        const current = await client.getPermissionStatus({ signal })
        const [first, ...rest] = current.permissions.map((permission) => permission.id)
        // Windows and Linux X11 have no OS permission flow: nothing to ask.
        if (first !== undefined) await client.requestPermissions({ ids: [first, ...rest] }, { signal })
        return await computeStatus(client, mapPlatform(platform, osRelease).platform)
      } catch (error) {
        throw wrapUpstream(error)
      }
    },

    async listApps(signal: AbortSignal): Promise<ComputerApp[]> {
      try {
        const client = await runtime.acquire()
        const apps = await client.listApps({ signal })
        return apps.map(mapApp)
      } catch (error) {
        throw wrapUpstream(error)
      }
    },

    async open(appId: string, signal: AbortSignal): Promise<ComputerAppSession> {
      try {
        const client = await runtime.acquire()
        return mapSession(await client.openAppSession({ appId }, { signal }))
      } catch (error) {
        throw wrapUpstream(error)
      }
    },

    async observe(sessionId, options, signal): Promise<ComputerObservation> {
      const input: ObserveStateInput = {
        appSessionId: sessionId,
        includeAX: options.tree,
        includeScreenshot: options.screenshot,
        activation: 'never',
      }
      try {
        const client = await runtime.acquire()
        return await mapObservation(await client.getAppState(input, { signal }), encode)
      } catch (error) {
        throw wrapUpstream(error)
      }
    },

    async act(sessionId, snapshotId, action, signal): Promise<ComputerActionResult> {
      try {
        const client = await runtime.acquire()
        const input = mapAction(sessionId, snapshotId, action)
        const result = await client.act(input, { signal })
        if (result.observation.status !== 'available') {
          return { status: 'completed', effect: 'applied' }
        }
        return {
          status: 'completed',
          effect: 'applied',
          observation: await mapObservation(result.observation.snapshot, encode),
        }
      } catch (error) {
        if (error instanceof ComputerUseError) {
          return { status: 'failed', code: error.code, message: error.message, effect: error.effect }
        }
        throw error
      }
    },

    async stop(sessionId: string, signal: AbortSignal): Promise<void> {
      try {
        const client = await runtime.acquire()
        await client.stopAppSession({ appSessionId: sessionId }, { signal })
      } catch (error) {
        throw wrapUpstream(error)
      }
    },

    close: () => runtime.close(),
  }
}

export { LazyRuntime } from './runtime.js'
export type { ComputerRuntimeClient, ObserveStateInput } from './runtime.js'
