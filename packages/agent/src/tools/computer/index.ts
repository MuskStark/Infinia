import type {
  ComputerApp,
  ComputerEffect,
  ComputerObservation,
  ComputerPort,
} from '@infinia/v2-protocol'

import type { Tool, ToolContext, ToolResult } from '../types.js'
import {
  ComputerInputSchema,
  computerApprovalLineOfInput,
  computerCapabilityOf,
  computerSummarize,
  computerTarget,
  toPortAction,
} from './input.js'
import type { ComputerInput } from './input.js'
import { ComputerSessionMap } from './session-state.js'

export { ComputerInputSchema } from './input.js'
export type { ComputerInput } from './input.js'

/**
 * The `computer` tool (specs/computer/SPEC.md, card C1): reads and operates
 * the UI of other apps through the injected port. Every product decision
 * lives here — the OS-permission gate (R5), app resolution (R6), the
 * per-session element references (R7), the observation output shape (R10)
 * and the failure mapping (R15); the port only forwards and normalizes.
 */

/** The tool's error codes (R5/R6/R7/R10/R15; CANCELLED per the runner's code). */
export const COMPUTER_ERROR_CODES = {
  unsupported: 'COMPUTER_UNSUPPORTED',
  permissionRequired: 'COMPUTER_PERMISSION_REQUIRED',
  appNotFound: 'COMPUTER_APP_NOT_FOUND',
  appAmbiguous: 'COMPUTER_APP_AMBIGUOUS',
  staleState: 'COMPUTER_STALE_STATE',
  observationUnavailable: 'COMPUTER_OBSERVATION_UNAVAILABLE',
  unavailable: 'COMPUTER_UNAVAILABLE',
  cancelled: 'CANCELLED',
} as const

/** R13: per-action deadline inside `execute` for every action but request-access. */
export const COMPUTER_CALL_TIMEOUT_MS = 60_000
/** R13: `request-access` waits for the user, so the ceiling is its deadline. */
export const COMPUTER_REQUEST_ACCESS_TIMEOUT_MS = 300_000
/** R12: the tree text the model reads is capped; the tool owns its own cap. */
const TREE_TEXT_MAX_CHARS = 24_000

const COMPUTER_TOOL_DESCRIPTION =
  'Read and operate the UI of other apps on this computer. Observe first (accessibility tree + screenshot), then act by element id; use screenshot coordinates only when no element fits. Every action returns the new state. Needs a model that can see images.'

/** A domain failure of the tool; thrown and mapped once at the boundary. */
class ComputerToolFailure extends Error {
  readonly code: string
  effect: ComputerEffect | undefined = undefined

  constructor(code: string, message: string) {
    super(message)
    this.name = 'ComputerToolFailure'
    this.code = code
  }
}

/** Factory options (R14): the clock behind the idle-session cleanup. */
export interface ComputerToolOptions {
  now?: (() => number) | undefined
}

export function createComputerTool(port: ComputerPort, options: ComputerToolOptions = {}): Tool<ComputerInput> {
  const sessions = new ComputerSessionMap()
  const now = options.now ?? ((): number => Date.now())
  return {
    name: 'computer',
    description: COMPUTER_TOOL_DESCRIPTION,
    inputSchema: ComputerInputSchema,
    capability: { effect: 'read', scope: 'system' },
    // R13: no computer action ever runs in parallel with another tool call.
    concurrentSafe: () => false,
    // R13: the runner's ceiling covers `request-access`; `execute` arms the
    // per-action deadline itself.
    timeoutMs: COMPUTER_REQUEST_ACCESS_TIMEOUT_MS,
    capabilityOf: computerCapabilityOf,
    target: computerTarget,
    approvalLine: computerApprovalLineOfInput,
    summarize: computerSummarize,
    execute: (input, ctx) => runComputerCall(port, sessions, now, input, ctx),
  }
}

async function runComputerCall(
  port: ComputerPort,
  sessions: ComputerSessionMap,
  now: () => number,
  input: ComputerInput,
  ctx: ToolContext,
): Promise<ToolResult> {
  // R14: incidental cleanup on every call, before anything else.
  await sessions.cleanup(ctx.sessionId, port, now(), ctx.signal, ctx.log)
  try {
    return await dispatchComputerCall(port, sessions, now, input, ctx)
  } catch (error) {
    return failureToResult(error, ctx)
  }
}

async function dispatchComputerCall(
  port: ComputerPort,
  sessions: ComputerSessionMap,
  now: () => number,
  input: ComputerInput,
  ctx: ToolContext,
): Promise<ToolResult> {
  const signal = AbortSignal.any([
    ctx.signal,
    AbortSignal.timeout(input.action === 'request-access' ? COMPUTER_REQUEST_ACCESS_TIMEOUT_MS : COMPUTER_CALL_TIMEOUT_MS),
  ])
  switch (input.action) {
    case 'status':
      // R5: the status read is the gate's own source — it never gates itself.
      return { ok: true, output: { ...(await port.status()), action: 'status' } }
    case 'request-access':
      return { ok: true, output: { ...(await port.requestAccess(signal)), action: 'request-access' } }
    case 'list-apps': {
      await requireRuntimeReady(port)
      return { ok: true, output: { action: 'list-apps', apps: await port.listApps(signal) } }
    }
    case 'observe':
      return observeApp(port, sessions, now, input, ctx, signal)
    case 'release':
      return releaseApp(port, sessions, input, ctx, signal)
    default:
      return actOnApp(port, sessions, now, input, ctx, signal)
  }
}

/** R5: no action that needs the runtime runs before platform + permissions. */
async function requireRuntimeReady(port: ComputerPort): Promise<void> {
  const status = await port.status()
  if (status.platform === 'unsupported') {
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.unsupported,
      status.reason ?? 'this platform has no computer-use runtime',
    )
  }
  const missing = status.permissions.filter((permission) => permission.status !== 'granted')
  if (missing.length > 0) {
    const labels = missing.map((permission) => permission.label).join(', ')
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.permissionRequired,
      `missing OS permission${missing.length > 1 ? 's' : ''} ${labels} — call request-access first`,
    )
  }
}

/** R6: bundle id exact, then name exact, then name case-insensitive; exactly one hit. */
async function resolveApp(port: ComputerPort, query: string, signal: AbortSignal): Promise<ComputerApp> {
  const apps = await port.listApps(signal)
  const byBundle = apps.filter((app) => app.bundleId === query)
  const byName = apps.filter((app) => app.name === query)
  const byFold = apps.filter((app) => app.name.toLowerCase() === query.toLowerCase())
  const hits = byBundle.length > 0 ? byBundle : byName.length > 0 ? byName : byFold
  const first = hits[0]
  if (hits.length === 1 && first !== undefined) return first
  if (first === undefined) {
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.appNotFound,
      `no running app matches "${query}" — call list-apps for the operable apps`,
    )
  }
  throw new ComputerToolFailure(
    COMPUTER_ERROR_CODES.appAmbiguous,
    `app "${query}" is ambiguous: ${hits.map((app) => app.name).join(', ')}`,
  )
}

async function observeApp(
  port: ComputerPort,
  sessions: ComputerSessionMap,
  now: () => number,
  input: Extract<ComputerInput, { action: 'observe' }>,
  ctx: ToolContext,
  signal: AbortSignal,
): Promise<ToolResult> {
  await requireRuntimeReady(port)
  const app = await resolveApp(port, input.app, signal)
  // R8: the stored app session is reused when present; otherwise open one.
  const stored = sessions.get(ctx.sessionId, app.id)
  const sessionId = stored !== undefined ? stored.sessionId : (await port.open(app.id, signal)).sessionId
  const observation = await port.observe(
    sessionId,
    { tree: input.tree !== false, screenshot: input.screenshot !== false },
    signal,
  )
  sessions.set(ctx.sessionId, {
    sessionId,
    snapshotId: observation.snapshotId,
    hasTree: observation.tree !== undefined,
    appId: app.id,
    lastUsedAt: now(),
  })
  return { ok: true, output: observationOutput(input.app, observation, 'observe') }
}

async function releaseApp(
  port: ComputerPort,
  sessions: ComputerSessionMap,
  input: Extract<ComputerInput, { action: 'release' }>,
  ctx: ToolContext,
  signal: AbortSignal,
): Promise<ToolResult> {
  await requireRuntimeReady(port)
  const app = await resolveApp(port, input.app, signal)
  const stored = sessions.get(ctx.sessionId, app.id)
  // Dropped before the stop so a failed stop cannot strand the entry.
  sessions.drop(ctx.sessionId, app.id)
  if (stored !== undefined) await port.stop(stored.sessionId, signal)
  return { ok: true, output: { action: 'release', app: input.app, released: true } }
}

/** The element member of an input action, when it addresses one. */
function elementOf(input: ComputerInput): string | undefined {
  switch (input.action) {
    case 'click':
    case 'scroll':
      return input.element
    case 'set-value':
    case 'perform':
      return input.element
    default:
      return undefined
  }
}

/** The input-class members of the union — the ones that act on an app. */
type ComputerActInput = Extract<
  ComputerInput,
  { action: 'click' | 'press-key' | 'type' | 'scroll' | 'drag' | 'set-value' | 'perform' }
>

async function actOnApp(
  port: ComputerPort,
  sessions: ComputerSessionMap,
  now: () => number,
  input: ComputerActInput,
  ctx: ToolContext,
  signal: AbortSignal,
): Promise<ToolResult> {
  await requireRuntimeReady(port)
  const app = await resolveApp(port, input.app, signal)
  const stored = sessions.get(ctx.sessionId, app.id)
  // R7: every input action acts on this conversation's newest observation;
  // element references additionally need that observation to have a tree.
  if (stored === undefined) {
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.staleState,
      `no observation of "${input.app}" in this conversation yet — observe the app again before ${input.action}`,
    )
  }
  const element = elementOf(input)
  if (element !== undefined && !stored.hasTree) {
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.staleState,
      `element ${element} needs the accessibility tree and the last observation of "${input.app}" carried none — observe the app again`,
    )
  }
  const action = toPortAction(input)
  if (action === null) {
    throw new ComputerToolFailure(COMPUTER_ERROR_CODES.unavailable, `"${String(input.action)}" performs no port action`)
  }
  const result = await port.act(stored.sessionId, stored.snapshotId, action, signal)
  if (result.status === 'failed') {
    // R15: `COMPUTER_<upstream code>`; a non-`none` effect must ride the error.
    const failure = new ComputerToolFailure(`COMPUTER_${result.code}`, result.message)
    if (result.effect !== 'none') failure.effect = result.effect
    throw failure
  }
  const observation = result.observation
  sessions.set(ctx.sessionId, {
    sessionId: stored.sessionId,
    snapshotId: observation !== undefined ? observation.snapshotId : stored.snapshotId,
    hasTree: observation !== undefined ? observation.tree !== undefined : stored.hasTree,
    appId: app.id,
    lastUsedAt: now(),
  })
  const output: Record<string, unknown> = observation !== undefined
    ? { ...observationOutput(input.app, observation, input.action), effect: result.effect, ...actionParamsOf(input) }
    : { action: input.action, app: input.app, effect: result.effect, ...actionParamsOf(input) }
  return { ok: true, output }
}

/** R10/R12: the observation output — capped tree text, image fields only when present. */
function observationOutput(
  app: string,
  observation: ComputerObservation,
  action: ComputerInput['action'],
): Record<string, unknown> {
  const tree = observation.tree
  const image = observation.image
  if (tree === undefined && image === undefined) {
    throw new ComputerToolFailure(
      COMPUTER_ERROR_CODES.observationUnavailable,
      `neither a tree nor a screenshot came back for "${app}" — the app's window may be gone`,
    )
  }
  const overCap = tree !== undefined && tree.text.length > TREE_TEXT_MAX_CHARS
  const output: Record<string, unknown> = {
    kind: 'computer-observation',
    action,
    app,
    window: observation.window,
    text: tree === undefined ? '' : overCap ? tree.text.slice(0, TREE_TEXT_MAX_CHARS) : tree.text,
    truncated: [...(tree?.truncated ?? []), ...(overCap ? ['text'] : [])],
  }
  if (image !== undefined) {
    output.mediaType = image.mediaType
    output.contentBase64 = image.contentBase64
    output.width = image.width
    output.height = image.height
  }
  return output
}

/**
 * Echo of the action's own parameters in a merged (post-action) output; a
 * `type`'s text rides `typedText` because the observation's tree owns `text`.
 */
function actionParamsOf(input: ComputerInput): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  switch (input.action) {
    case 'click':
      if (input.element !== undefined) params.element = input.element
      if (input.x !== undefined) params.x = input.x
      if (input.y !== undefined) params.y = input.y
      if (input.button !== undefined) params.button = input.button
      if (input.count !== undefined) params.count = input.count
      break
    case 'press-key':
      params.key = input.key
      break
    case 'type':
      params.typedText = input.text
      break
    case 'scroll':
      params.direction = input.direction
      params.pages = input.pages
      if (input.element !== undefined) params.element = input.element
      break
    case 'drag':
      params.from = input.from
      params.to = input.to
      break
    case 'set-value':
      params.element = input.element
      params.value = input.value
      break
    case 'perform':
      params.element = input.element
      params.actionName = input.actionName
      break
    default:
      break
  }
  return params
}

/** R15: the single catch — domain failures verbatim, port throws mapped. */
function failureToResult(error: unknown, ctx: ToolContext): ToolResult {
  if (error instanceof ComputerToolFailure) {
    const detail: { code: string; message: string; effect?: ComputerEffect } = { code: error.code, message: error.message }
    if (error.effect !== undefined) detail.effect = error.effect
    return { ok: false, error: detail }
  }
  if (ctx.signal.aborted) {
    return { ok: false, error: { code: COMPUTER_ERROR_CODES.cancelled, message: `cancelled: ${messageOf(error)}` } }
  }
  const upstreamCode =
    typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined
  const code = upstreamCode === undefined ? COMPUTER_ERROR_CODES.unavailable : `COMPUTER_${upstreamCode}`
  return { ok: false, error: { code, message: messageOf(error) } }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
