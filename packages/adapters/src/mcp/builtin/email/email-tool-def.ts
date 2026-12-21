import { z } from 'zod'

import type { JsonValue } from '@infinia/v2-protocol'

import { uiMeta, type EmailToolAnnotations, type EmailToolDefinition, type EmailToolInputSchema } from './email-tools.js'

/**
 * Tool-definition helper shared by the contacts-card modules of the built-in
 * `email` server (specs/mail R30/R31): one place that turns a name,
 * description, effect and App-visibility flag into the definition shape the
 * server shell lists — `readOnlyHint` for the `read` effect, and
 * `visibility: ['app']` for the app-only tools the model never sees.
 */

export interface EmailToolSpec<Args extends Record<string, unknown>> {
  readonly name: string
  readonly description: string
  /** R31: `read` tools carry `readOnlyHint`; every other tool is `write`. */
  readonly readOnly?: boolean
  /** R30: app-only tools answer `visibility: ['app']` in the `_meta.ui`. */
  readonly appOnly?: boolean
  readonly inputSchema: EmailToolInputSchema
  readonly arguments: z.ZodType<Args>
}

export function defineEmailTool<Args extends Record<string, unknown>>(spec: EmailToolSpec<Args>): EmailToolDefinition<Args> {
  const annotations: EmailToolAnnotations = spec.readOnly === true ? { readOnlyHint: true } : {}
  return {
    name: spec.name,
    description: spec.description,
    annotations,
    inputSchema: spec.inputSchema,
    arguments: spec.arguments,
    meta: uiMeta(spec.appOnly === true ? ['app'] : undefined),
  }
}

/** The error's own message, through `Error` and non-`Error` throws alike. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Replaces every occurrence of the password with `<redacted>` (R5). */
export function redactPassword(text: string, password: string): string {
  if (password === '') return text
  return text.split(password).join('<redacted>')
}

/**
 * Views a freshly built record array as its JSON document type for
 * `MailStore.read`/`update`: the stored shapes are interfaces, which
 * TypeScript gives no implicit index signature, so the store's `JsonValue`
 * constraint needs the intersection — one honest cast instead of one per
 * mutation.
 */
export function jsonDocument<T>(value: T[]): T[] & JsonValue {
  return value as T[] & JsonValue
}
