import type { Clock, Event, Logger } from '@infinia/v2-protocol'

import { PermissionBrokerService } from '../permission/broker.js'
import type { NegotiateCall } from '../permission/broker.js'

import type { McpCallbackContext, McpCallbackError } from './sampling.js'

/**
 * MCP `elicitation/create` handling (S-07 R16, card R2.5). The service turns
 * a server-initiated form request into one `approval.requested` frame with
 * `kind:"form"` (options narrowed to `["allow-once","deny"]`), waits on the
 * existing `PermissionBrokerService` negotiation and maps the outcome onto
 * the three MCP answers: `accept` (+ validated content), `decline` (deny) and
 * `cancel` (timeout, turn cancellation, fail-closed). Frames are returned to
 * the caller for publication; form values arrive on the negotiation
 * resolution (`NegotiationResolution.form`, supplied by the transport layers).
 */

/** Server-visible JSON-RPC error code for malformed elicitation params. */
export const DEFAULT_ELICITATION_RPC_CODE = -32602

/** The three MCP elicitation answers. */
export type ElicitationAction =
  | { action: 'accept'; content: Record<string, string | number | boolean> }
  | { action: 'decline' }
  | { action: 'cancel' }

export type ElicitationOutcome =
  | { ok: true; result: ElicitationAction; events: Event[] }
  | { ok: false; error: McpCallbackError; events: Event[] }

export interface McpElicitationServiceOptions {
  /**
   * Fallback negotiation path (card R2.5 item 3): used when the callback
   * context names no owning-session broker. Production wiring always passes
   * the session broker through the context, so this stays unset there.
   */
  broker?: PermissionBrokerService | null
  clock: Clock
  logger?: Logger
}

export class McpElicitationService {
  private readonly broker: PermissionBrokerService | null
  private readonly clock: Clock
  private readonly logger: Logger | undefined
  private approvalSeq = 0

  constructor(options: McpElicitationServiceOptions) {
    this.broker = options.broker ?? null
    this.clock = options.clock
    this.logger = options.logger
  }

  /**
   * Handles one server-initiated `elicitation/create`. Never throws; resolves
   * with the MCP answer plus every frame produced along the way.
   */
  async handle(
    params: Record<string, unknown> | undefined,
    ctx: McpCallbackContext,
  ): Promise<ElicitationOutcome> {
    const normalized = this.normalize(params)
    if (!normalized.ok) return { ok: false, error: normalized.error, events: [] }

    // The owning session's broker wins (card MCP 收尾); none at all fails
    // closed to `cancel` — never send a form answer without an approval.
    const broker = ctx.broker ?? this.broker
    if (broker === null) return { ok: true, result: { action: 'cancel' }, events: [] }

    this.approvalSeq += 1
    const call: NegotiateCall = {
      callId: `form_${this.approvalSeq}`,
      tool: 'elicitation',
      capability: { effect: 'read', scope: 'outside' },
      key: ctx.serverId,
      sandbox: ctx.sandbox,
      kind: 'form',
      form: { message: normalized.message, requestedSchema: normalized.requestedSchema },
      title: `Form request from MCP server "${ctx.serverName}"`,
      reason: 'the MCP server asks you to fill in a form',
    }
    const { resolution, events } = await broker.negotiate(call, ctx.negotiation)

    if (resolution.decision === 'allow-once') {
      const content = resolution.form ?? {}
      const checked = validateFormContent(normalized.requestedSchema, content)
      if (!checked.ok) {
        // The transport layers validate before settling; reaching here means
        // unusable content — fail closed to `cancel`, never send bad data.
        this.logger?.warn('elicitation answer failed validation', {
          serverId: ctx.serverId,
          path: checked.path,
        })
        return { ok: true, result: { action: 'cancel' }, events }
      }
      return { ok: true, result: { action: 'accept', content: checked.content }, events }
    }
    if (resolution.decision === 'deny' && resolution.by === 'user') {
      return { ok: true, result: { action: 'decline' }, events }
    }
    // timeout / cancel endings map to `cancel` (R16).
    return { ok: true, result: { action: 'cancel' }, events }
  }

  // --- internals -------------------------------------------------------------

  /** Shallow params check (R16): a message string and a JSON-schema object. */
  private normalize(
    params: Record<string, unknown> | undefined,
  ): { ok: true; message: string; requestedSchema: Record<string, unknown> } | { ok: false; error: McpCallbackError } {
    if (!isRecord(params)) {
      return {
        ok: false,
        error: {
          code: DEFAULT_ELICITATION_RPC_CODE,
          message: 'elicitation params must be a JSON object',
        },
      }
    }
    const message = params['message']
    if (typeof message !== 'string') {
      return {
        ok: false,
        error: { code: DEFAULT_ELICITATION_RPC_CODE, message: 'message must be a string' },
      }
    }
    const requestedSchema = params['requestedSchema']
    if (!isRecord(requestedSchema)) {
      return {
        ok: false,
        error: {
          code: DEFAULT_ELICITATION_RPC_CODE,
          message: 'requestedSchema must be a JSON object',
        },
      }
    }
    return { ok: true, message, requestedSchema }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * R16 shallow validation of user-supplied form values against the requested
 * schema: required present, string/number/boolean (integer) types, enum
 * membership, numeric minimum/maximum, string minLength/maxLength. Unknown
 * keys and unsupported property types fail closed; `format` is deliberately
 * not validated (自定决策: format errors are the server's problem).
 */
export function validateFormContent(
  requestedSchema: Record<string, unknown>,
  form: Record<string, string | number | boolean>,
): { ok: true; content: Record<string, string | number | boolean> } | { ok: false; path: string; message: string } {
  const fail = (path: string, message: string): { ok: false; path: string; message: string } => ({
    ok: false,
    path,
    message,
  })
  const properties = isRecord(requestedSchema['properties']) ? requestedSchema['properties'] : {}
  const required = Array.isArray(requestedSchema['required'])
    ? requestedSchema['required'].filter((entry): entry is string => typeof entry === 'string')
    : []
  for (const key of required) {
    if (!(key in form)) return fail(key, 'missing required value')
  }
  const content: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(form)) {
    const property = properties[key]
    if (!isRecord(property)) return fail(key, 'unknown property')
    const type = property['type']
    if (type === 'string') {
      if (typeof value !== 'string') return fail(key, 'value must be a string')
      const minLength = property['minLength']
      if (typeof minLength === 'number' && value.length < minLength) return fail(key, 'value is too short')
      const maxLength = property['maxLength']
      if (typeof maxLength === 'number' && value.length > maxLength) return fail(key, 'value is too long')
    } else if (type === 'number' || type === 'integer') {
      if (typeof value !== 'number' || Number.isNaN(value)) return fail(key, 'value must be a number')
      if (type === 'integer' && !Number.isInteger(value)) return fail(key, 'value must be an integer')
      const minimum = property['minimum']
      if (typeof minimum === 'number' && value < minimum) return fail(key, 'value is below the minimum')
      const maximum = property['maximum']
      if (typeof maximum === 'number' && value > maximum) return fail(key, 'value is above the maximum')
    } else if (type === 'boolean') {
      if (typeof value !== 'boolean') return fail(key, 'value must be a boolean')
    } else {
      return fail(key, `unsupported property type '${String(type)}'`)
    }
    if (Array.isArray(property['enum']) && !property['enum'].some((entry) => entry === value)) {
      return fail(key, 'value is not one of the allowed choices')
    }
    content[key] = value
  }
  return { ok: true, content }
}
