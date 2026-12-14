import { z } from 'zod'

import type { ComputerAction } from '@infinia/v2-protocol'

import type { Capability } from '../../permission/index.js'

/**
 * Input schema and the decision-key/approval-line/summary mappings of the
 * `computer` tool (specs/computer/SPEC.md, S-26): one tool, discriminated on
 * `action`, strict per member (unknown fields reject). The approval line of
 * the input-class actions spells `<verb> <params> → <app>` (R4); quoted
 * values are capped so a huge paste cannot flood the approval card.
 */

const AppRef = z.string().min(1)
const ElementRef = z.string().min(1)
const Coordinate = z.number().int().nonnegative()

const StatusActionSchema = z.strictObject({ action: z.literal('status') })
const RequestAccessActionSchema = z.strictObject({ action: z.literal('request-access') })
const ListAppsActionSchema = z.strictObject({ action: z.literal('list-apps') })
const ObserveActionSchema = z.strictObject({
  action: z.literal('observe'),
  app: AppRef,
  tree: z.boolean().optional(),
  screenshot: z.boolean().optional(),
})
const ClickActionSchema = z.strictObject({
  action: z.literal('click'),
  app: AppRef,
  element: ElementRef.optional(),
  x: Coordinate.optional(),
  y: Coordinate.optional(),
  button: z.enum(['left', 'middle', 'right']).optional(),
  count: z.number().int().min(1).max(3).optional(),
})
const PressKeyActionSchema = z.strictObject({
  action: z.literal('press-key'),
  app: AppRef,
  key: z.string().min(1).max(40),
})
const TypeActionSchema = z.strictObject({
  action: z.literal('type'),
  app: AppRef,
  text: z.string().min(1).max(2000),
})
const ScrollActionSchema = z.strictObject({
  action: z.literal('scroll'),
  app: AppRef,
  direction: z.enum(['up', 'down', 'left', 'right']),
  pages: z.number().int().min(1).max(20),
  element: ElementRef.optional(),
})
const DragActionSchema = z.strictObject({
  action: z.literal('drag'),
  app: AppRef,
  from: z.strictObject({ x: Coordinate, y: Coordinate }),
  to: z.strictObject({ x: Coordinate, y: Coordinate }),
})
const SetValueActionSchema = z.strictObject({
  action: z.literal('set-value'),
  app: AppRef,
  element: ElementRef,
  value: z.string().max(10_000),
})
// The spec's table names this member `action`, which is the discriminator —
// the semantic action rides `actionName` instead (spec gap, reported).
const PerformActionSchema = z.strictObject({
  action: z.literal('perform'),
  app: AppRef,
  element: ElementRef,
  actionName: z.string().min(1),
})
const ReleaseActionSchema = z.strictObject({ action: z.literal('release'), app: AppRef })

export const ComputerInputSchema = z
  .discriminatedUnion('action', [
    StatusActionSchema,
    RequestAccessActionSchema,
    ListAppsActionSchema,
    ObserveActionSchema,
    ClickActionSchema,
    PressKeyActionSchema,
    TypeActionSchema,
    ScrollActionSchema,
    DragActionSchema,
    SetValueActionSchema,
    PerformActionSchema,
    ReleaseActionSchema,
  ])
  .superRefine((value, issues) => {
    if (value.action === 'observe' && value.tree === false && value.screenshot === false) {
      issues.addIssue({ code: 'custom', path: ['tree'], message: 'observe needs at least one of tree/screenshot to be true' })
    }
    if (value.action === 'click') {
      const byElement = value.element !== undefined
      const byCoordinates = value.x !== undefined || value.y !== undefined
      if (byElement === byCoordinates) {
        issues.addIssue({ code: 'custom', path: ['element'], message: 'click needs exactly one of element or x/y' })
      } else if (!byElement && (value.x === undefined || value.y === undefined)) {
        issues.addIssue({ code: 'custom', path: ['x'], message: 'click needs both x and y' })
      }
    }
  })
export type ComputerInput = z.infer<typeof ComputerInputSchema>

/** The actions that change the app's state (R2: execute + system). */
const INPUT_ACTIONS: readonly string[] = ['click', 'press-key', 'type', 'scroll', 'drag', 'set-value', 'perform']

function isInputAction(action: string): boolean {
  return INPUT_ACTIONS.includes(action)
}

/** R2: input-class actions are execute+system, everything else read+system. */
export function computerCapabilityOf(input: ComputerInput): Capability {
  return isInputAction(input.action) ? { effect: 'execute', scope: 'system' } : { effect: 'read', scope: 'system' }
}

/**
 * The decision key (R3): `<app>` for the input-class actions — so an
 * allow-always rule on the app name covers every input action against it —
 * and the spelled verb for the read-only ones.
 */
export function computerTarget(input: ComputerInput): string {
  switch (input.action) {
    case 'status':
      return 'status'
    case 'request-access':
      return 'access'
    case 'list-apps':
      return 'apps'
    case 'observe':
      return `observe ${input.app}`
    case 'release':
      return `release ${input.app}`
    default:
      return input.app
  }
}

/** A quoted value on the approval line, capped at 80 characters with `…`. */
const QUOTED_MAX_CHARS = 80

function quoted(value: string): string {
  return value.length > QUOTED_MAX_CHARS ? `"${value.slice(0, QUOTED_MAX_CHARS)}…"` : `"${value}"`
}

type ActionRecord = Record<string, unknown>

function readNumber(record: ActionRecord, key: string): string {
  const value = record[key]
  return typeof value === 'number' ? String(value) : '?'
}

function readPoint(record: ActionRecord, key: string): string {
  const point = record[key]
  if (typeof point !== 'object' || point === null) return '?,?'
  const shaped = point as ActionRecord
  return `${readNumber(shaped, 'x')},${readNumber(shaped, 'y')}`
}

function readQuoted(record: ActionRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') return quoted(value)
  }
  return quoted('')
}

/**
 * `<verb> <params> → <app>` for the input-class actions, spelled off the raw
 * members — it serves both the approval card (from the validated input) and
 * the completed summary (from the merged output, where a `type`'s own text
 * rides `typedText` because the observation's tree owns `text`). Read-only
 * actions fall back to the target, which is their approval line.
 */
export function computerApprovalLine(record: ActionRecord): string {
  const app = typeof record.app === 'string' ? record.app : ''
  switch (record.action) {
    case 'click':
      return typeof record.element === 'string'
        ? `click element ${record.element} → ${app}`
        : `click ${readNumber(record, 'x')},${readNumber(record, 'y')} → ${app}`
    case 'press-key':
      return `press-key ${typeof record.key === 'string' ? record.key : '?'} → ${app}`
    case 'type':
      return `type ${readQuoted(record, ['typedText', 'text'])} → ${app}`
    case 'scroll':
      return `scroll ${typeof record.direction === 'string' ? record.direction : '?'} ${readNumber(record, 'pages')} pages → ${app}`
    case 'drag':
      return `drag ${readPoint(record, 'from')} → ${readPoint(record, 'to')} → ${app}`
    case 'set-value':
      return `set-value element ${typeof record.element === 'string' ? record.element : '?'} = ${readQuoted(record, ['value'])} → ${app}`
    case 'perform':
      return `perform element ${typeof record.element === 'string' ? record.element : '?'}: ${readQuoted(record, ['actionName'])} → ${app}`
    default:
      return typeof record.action === 'string' && isInputAction(record.action)
        ? `${record.action} → ${app}`
        : `? → ${app}`
  }
}

/** The tool's `approvalLine` member: the line for input actions, else the target. */
export function computerApprovalLineOfInput(input: ComputerInput): string {
  return isInputAction(input.action) ? computerApprovalLine(input as ActionRecord) : computerTarget(input)
}

/** The completed-call summary (S-02 R9), read off the output object. */
export function computerSummarize(output: unknown): string {
  const shape = output as ActionRecord
  switch (shape.action) {
    case 'status':
      return 'computer status'
    case 'request-access':
      return 'requested computer access'
    case 'list-apps': {
      const apps = Array.isArray(shape.apps) ? shape.apps.length : 0
      return `listed ${String(apps)} apps`
    }
    case 'observe': {
      const app = typeof shape.app === 'string' ? shape.app : ''
      return typeof shape.width === 'number' && typeof shape.height === 'number'
        ? `observe ${app} (${String(shape.width)}x${String(shape.height)})`
        : `observe ${app} (no screenshot)`
    }
    case 'release':
      return `release ${typeof shape.app === 'string' ? shape.app : ''}`
    default:
      return computerApprovalLine(shape)
  }
}

/** Maps a validated input onto the port's action; null for the read-only ones. */
export function toPortAction(input: ComputerInput): ComputerAction | null {
  switch (input.action) {
    case 'click':
      return {
        kind: 'click',
        ...(input.element !== undefined ? { element: input.element } : {}),
        ...(input.x !== undefined ? { x: input.x } : {}),
        ...(input.y !== undefined ? { y: input.y } : {}),
        ...(input.button !== undefined ? { button: input.button } : {}),
        ...(input.count !== undefined ? { count: input.count } : {}),
      }
    case 'press-key':
      return { kind: 'press-key', key: input.key }
    case 'type':
      return { kind: 'type', text: input.text }
    case 'scroll':
      return {
        kind: 'scroll',
        direction: input.direction,
        pages: input.pages,
        ...(input.element !== undefined ? { element: input.element } : {}),
      }
    case 'drag':
      return { kind: 'drag', from: input.from, to: input.to }
    case 'set-value':
      return { kind: 'set-value', element: input.element, value: input.value }
    case 'perform':
      return { kind: 'perform', element: input.element, action: input.actionName }
    default:
      return null
  }
}
